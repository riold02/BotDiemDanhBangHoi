const fs = require('node:fs');
const path = require('node:path');
const {
    Client,
    GatewayIntentBits,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    AttachmentBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} = require('discord.js');
const { db, getSetting, setSetting, bindIngameNameToDiscord } = require('./db');

let client = null;
let botStatus = {
    connected: false,
    username: '',
    tag: '',
    guildName: '',
    memberCount: 0,
    lastError: ''
};
let schedulerTimer = null;
let roleEmojiCache = {
    Tank: '🛡️',
    DPS: '⚔️',
    Heal: '🌿'
};

function formatRoleMention(rawRole) {
    const clean = String(rawRole || '').trim();
    if (!clean) return '';
    const lower = clean.replace(/^@/, '').toLowerCase();
    if (lower === 'everyone') return '@everyone';
    if (lower === 'here') return '@here';
    if (/^\d{15,22}$/.test(clean)) return `<@&${clean}>`;
    if (clean.startsWith('<@&') && clean.endsWith('>')) return clean;
    return clean;
}

// Hỗ trợ nhập Role bằng ID, @tên role (VD: Bang 1), everyone/here; nhiều role cách nhau bằng dấu phẩy
async function resolveRoleMentions(rawRoles) {
    const parts = String(rawRoles || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    if (parts.length === 0) return '';

    const guildId = getSetting('discord_guild_id', '').trim();
    const guild = client ? ((guildId && client.guilds.cache.get(guildId)) || client.guilds.cache.first()) : null;
    let roles = null;
    if (guild) {
        roles = await guild.roles.fetch().catch(() => null);
    }

    const out = [];
    for (const part of parts) {
        const direct = formatRoleMention(part);
        if (direct !== part || /^@(everyone|here)$/i.test(direct) || /^<@&\d+>$/.test(direct)) {
            out.push(direct);
            continue;
        }
        const wanted = part.replace(/^@/, '').trim().toLowerCase();
        const found = roles ? roles.find(r => r.name.replace(/^@/, '').trim().toLowerCase() === wanted) : null;
        if (found) {
            out.push(found.id === guild.id ? '@everyone' : `<@&${found.id}>`);
        } else {
            console.warn(`Không tìm thấy Role Discord tên "${part}" trong Server.`);
        }
    }
    return out.join(' ');
}
function parseButtonEmoji(emojiStr) {
    const raw = String(emojiStr || '⚔️').trim();
    const customMatch = raw.match(/^<(a?):([a-zA-Z0-9_]+):(\d+)>$/);
    if (customMatch) {
        return {
            animated: customMatch[1] === 'a',
            name: customMatch[2],
            id: customMatch[3]
        };
    }
    return raw || '⚔️';
}

// Tự động đồng bộ 8 Icon Hệ Phái PNG + 3 Icon Vai Trò (Tank/DPS/Heal) lên Discord Application Emojis
async function syncDiscordApplicationEmojis() {
    const token = (process.env.DISCORD_BOT_TOKEN || '').trim();
    const appId = client?.application?.id || client?.user?.id || (process.env.DISCORD_CLIENT_ID || '').trim();
    if (!token || !appId) return;

    const headers = {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json'
    };

    try {
        const listResp = await fetch(`https://discord.com/api/v10/applications/${appId}/emojis`, { headers });
        if (!listResp.ok) return;
        const listData = await listResp.json();
        const existing = new Map((listData.items || []).map(e => [e.name, e.id]));

        const ensureAppEmoji = async (emojiName, relativeFilePath) => {
            let emojiId = existing.get(emojiName);
            if (!emojiId) {
                const fullPath = path.join(__dirname, '..', 'public', relativeFilePath.replace(/^\//, ''));
                if (!fs.existsSync(fullPath)) return null;
                const b64 = fs.readFileSync(fullPath).toString('base64');
                const createResp = await fetch(`https://discord.com/api/v10/applications/${appId}/emojis`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        name: emojiName,
                        image: `data:image/png;base64,${b64}`
                    })
                });
                const created = await createResp.json().catch(() => null);
                if (created && created.id) {
                    emojiId = created.id;
                    existing.set(emojiName, emojiId);
                }
            }
            return emojiId ? `<:${emojiName}:${emojiId}>` : null;
        };

        // 1. Đồng bộ 8 Icon Hệ Phái
        const classes = db.prepare('SELECT * FROM classes ORDER BY sort_order, id').all();
        for (const cls of classes) {
            if (!cls.icon_url || !cls.icon_url.endsWith('.png')) continue;
            const safeCode = cls.code.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20) || `cls${cls.id}`;
            const emojiName = `nth_${safeCode}`;
            const customTag = await ensureAppEmoji(emojiName, cls.icon_url);
            if (customTag && cls.emoji !== customTag) {
                db.prepare('UPDATE classes SET emoji = ? WHERE id = ?').run(customTag, cls.id);
            }
        }

        // 2. Đồng bộ 3 Icon Vai Trò (Tank, DPS, Heal)
        const tankTag = await ensureAppEmoji('nth_role_tank', '/icons/tanker.png');
        const dpsTag = await ensureAppEmoji('nth_role_dps', '/icons/dps.png');
        const healTag = await ensureAppEmoji('nth_role_heal', '/icons/heal.png');
        if (tankTag) roleEmojiCache.Tank = tankTag;
        if (dpsTag) roleEmojiCache.DPS = dpsTag;
        if (healTag) roleEmojiCache.Heal = healTag;

        // 3. Đặt Avatar cho Bot từ Logo Bang Hội đã cấu hình (hoặc guild-logo.png)
        if (client?.user) {
            const logoInfo = getLogoAttachmentIfPng();
            if (logoInfo && fs.existsSync(logoInfo.path)) {
                const avatarFlagKey = `bot_avatar_synced_for_${path.basename(logoInfo.path)}`;
                if (getSetting(avatarFlagKey, '') !== '1' || !client.user.avatar) {
                    const updatedUser = await client.user.setAvatar(fs.readFileSync(logoInfo.path)).catch(() => null);
                    if (updatedUser) {
                        setSetting(avatarFlagKey, '1');
                    }
                }
            }
        }
    } catch (err) {
        console.error('Sync application emojis warning:', err.message);
    }
}

function getLogoAttachmentIfPng() {
    // Logo Luyện Hồn Tông cố định, không phụ thuộc cấu hình
    const defaultCrest = path.join(__dirname, '..', 'public', 'images', 'guild-logo.png');
    if (fs.existsSync(defaultCrest)) {
        return { path: defaultCrest, name: 'guild-logo.png' };
    }
    const fallbackPng = path.join(__dirname, '..', 'public', 'icon-192.png');
    if (fs.existsSync(fallbackPng)) {
        return { path: fallbackPng, name: 'guild-logo.png' };
    }
    return null;
}

function buildSessionEmbedAndComponents(sessionId) {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!session) return null;

    const classes = db.prepare('SELECT * FROM classes ORDER BY sort_order, id').all();
    const attendances = db.prepare(`
        SELECT a.*, m.ign, m.ingame_name, m.discord_id, c.name AS class_name, c.role AS class_role, c.emoji AS class_emoji
        FROM attendances a
        JOIN members m ON a.member_id = m.id
        JOIN classes c ON a.class_id = c.id
        WHERE a.session_id = ?
        ORDER BY a.id
    `).all(sessionId);

    const going = attendances.filter(a => a.status === 'going');
    const subs = attendances.filter(a => a.status === 'sub');
    const lates = attendances.filter(a => a.status === 'late');
    const absents = attendances.filter(a => a.status === 'absent');

    const tankCount = going.filter(a => a.class_role === 'Tank').length;
    const dpsCount = going.filter(a => a.class_role === 'DPS').length;
    const healCount = going.filter(a => a.class_role === 'Heal').length;

    const isOpen = session.status === 'open';
    const guildName = getSetting('guild_name', 'Luyện Hồn Tông');
    const logoInfo = getLogoAttachmentIfPng();

    const embed = new EmbedBuilder()
        .setColor(isOpen ? 0xf59e0b : 0x64748b)
        .setAuthor({
            name: `${guildName} · Hệ Thống Điểm Danh Bang Chiến 60vs60`,
            ...(logoInfo ? { iconURL: `attachment://${logoInfo.name}` } : {})
        })
        .setTitle(`⚔️ [${session.event_type.toUpperCase()}] ${session.title}`)
        .setDescription([
            session.notes ? `> 📝 *${session.notes}*` : '',
            `🕒 **Giờ bắt đầu:** \`${session.start_time.replace('T', ' ')} (GMT+7)\` · 🔒 **Đóng form:** \`${session.close_time.replace('T', ' ')}\``,
            `📌 **Trạng thái:** ${isOpen ? '🟢 **ĐANG MỞ ĐĂNG KÝ**' : '🔴 **ĐÃ ĐÓNG FORM**'}`,
            `📊 **Quân số chính thức:** **${going.length}/60** *(+${subs.length} dự bị)* — ${roleEmojiCache.Tank} Tank: **${tankCount}** | ${roleEmojiCache.DPS} DPS: **${dpsCount}** | ${roleEmojiCache.Heal} Heal: **${healCount}**`
        ].filter(Boolean).join('\n'))
        .setFooter({
            text: `${guildName} · Phiên #${session.id} · Bấm nút hệ phái bên dưới để điểm danh`,
            ...(logoInfo ? { iconURL: `attachment://${logoInfo.name}` } : {})
        })
        .setTimestamp();

    if (logoInfo) {
        embed.setThumbnail(`attachment://${logoInfo.name}`);
    }

    // Chia danh sách theo từng hệ phái chuẩn 3 cột Raid-Helper với Icon Logo Hệ Phái thật
    for (const cls of classes) {
        const clsMembers = going.filter(a => a.class_id === cls.id);
        const listStr = clsMembers.length > 0
            ? clsMembers.map((a, idx) => `\`${idx + 1}.\` **${a.ingame_name || a.ign}**`).join('\n').slice(0, 950)
            : '*Chưa có*';
        embed.addFields({
            name: `${cls.emoji || '⚔️'} ${cls.name} (${clsMembers.length})`,
            value: listStr,
            inline: true
        });
    }

    // Đệm ô trống để đủ bội số của 3 cột trước khi xuống hàng Dự bị / Online trễ / Báo vắng
    const remainder = classes.length % 3;
    if (remainder !== 0) {
        const padCount = 3 - remainder;
        for (let p = 0; p < padCount; p++) {
            embed.addFields({ name: '\u200b', value: '\u200b', inline: true });
        }
    }

    const formatExtraList = (arr) => arr.length > 0
        ? arr.map(a => `${a.class_emoji || ''} **${a.ingame_name || a.ign}**${a.note ? ` *(${a.note})*` : ''}`).join(', ').slice(0, 950)
        : '*Không có*';

    embed.addFields(
        { name: `🔄 Dự bị sẵn sàng (${subs.length})`, value: formatExtraList(subs), inline: true },
        { name: `⏰ Online trễ (${lates.length})`, value: formatExtraList(lates), inline: true },
        { name: `🚫 Báo Off (${absents.length})`, value: formatExtraList(absents), inline: true }
    );

    // Tạo các hàng nút bấm hệ phái với Custom Application Emoji thật của từng phái
    const rows = [];
    const maxClassButtons = classes.slice(0, 20);
    for (let i = 0; i < maxClassButtons.length; i += 5) {
        const chunk = maxClassButtons.slice(i, i + 5);
        const row = new ActionRowBuilder();
        for (const cls of chunk) {
            const btn = new ButtonBuilder()
                .setCustomId(`capy_att_cls_${session.id}_${cls.id}`)
                .setLabel(cls.name)
                .setStyle(cls.role === 'Tank' ? ButtonStyle.Primary : cls.role === 'Heal' ? ButtonStyle.Success : ButtonStyle.Secondary)
                .setDisabled(!isOpen);

            try {
                btn.setEmoji(parseButtonEmoji(cls.emoji));
            } catch (_) {
                btn.setEmoji('⚔️');
            }
            row.addComponents(btn);
        }
        rows.push(row);
    }

    if (rows.length < 5) {
        const statusRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`capy_att_st_${session.id}_sub`)
                .setLabel('Dự bị')
                .setEmoji('🔄')
                .setStyle(ButtonStyle.Primary)
                .setDisabled(!isOpen),
            new ButtonBuilder()
                .setCustomId(`capy_att_st_${session.id}_late`)
                .setLabel('Online trễ')
                .setEmoji('⏰')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!isOpen),
            new ButtonBuilder()
                .setCustomId(`capy_att_st_${session.id}_absent`)
                .setLabel('Báo Off')
                .setEmoji('🚫')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(!isOpen),
            new ButtonBuilder()
                .setCustomId(`capy_att_ign_${session.id}`)
                .setLabel('Gắn Tên Ingame')
                .setEmoji('✏️')
                .setStyle(ButtonStyle.Secondary)
        );
        rows.push(statusRow);
    }

    const files = logoInfo ? [new AttachmentBuilder(logoInfo.path, { name: logoInfo.name })] : [];
    return { embed, components: rows, files };
}

function getDefaultChannelForEventType(eventType) {
    const isScrim = /scrim/i.test(String(eventType || ''));
    if (isScrim) {
        return getSetting('scrim_channel_id', '') || getSetting('default_attendance_channel_id', '');
    }
    return getSetting('bangchien_channel_id', '') || getSetting('default_attendance_channel_id', '');
}

async function postOrUpdateSessionOnDiscord(sessionId, options = {}) {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!session) throw new Error('Không tìm thấy phiên hoạt động.');

    if (!client || !botStatus.connected) {
        throw new Error('Discord Bot chưa kết nối.');
    }

    const typeDefaultCh = getDefaultChannelForEventType(session.event_type);
    const channelId = (options.channelId || '').trim()
        || (session.discord_message_id ? (session.channel_id || typeDefaultCh) : (typeDefaultCh || session.channel_id));
    if (!channelId) {
        throw new Error(`Chưa chọn Kênh Discord cho ${session.event_type} trong mục Cấu hình.`);
    }

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
        throw new Error(`Không tìm thấy kênh Discord (ID: ${channelId}) hoặc Bot không có quyền gửi tin nhắn.`);
    }

    const payload = buildSessionEmbedAndComponents(sessionId);
    const shouldPingRole = options.pingRole !== undefined ? Boolean(options.pingRole) : true;
    const roleMention = shouldPingRole ? await resolveRoleMentions(getSetting('event_role_id', '')) : '';
    const customMsg = String(options.customMessage || '').trim();
    const headline = customMsg || `🔔 **Mở điểm danh ${session.event_type}: ${session.title}** — anh em bấm chọn hệ phái bên dưới giúp mình nhé!`;
    const contentMsg = roleMention ? `${roleMention} ${headline}` : headline;

    if (session.discord_message_id && (!options.channelId || options.channelId === session.channel_id)) {
        try {
            const existingMsg = await channel.messages.fetch(session.discord_message_id);
            if (existingMsg) {
                await existingMsg.edit({
                    content: options.customMessage !== undefined ? contentMsg : existingMsg.content,
                    embeds: [payload.embed],
                    components: payload.components,
                    files: payload.files
                });
                return { messageId: existingMsg.id, channelId, updated: true };
            }
        } catch (_) { }
    }

    const sent = await channel.send({
        content: contentMsg,
        embeds: [payload.embed],
        components: payload.components,
        files: payload.files
    });

    db.prepare('UPDATE sessions SET discord_message_id = ?, channel_id = ? WHERE id = ?').run(sent.id, channelId, sessionId);
    return { messageId: sent.id, channelId, updated: false };
}

async function summonRegisteredMembersOnDiscord(sessionId, options = {}) {
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
    if (!session) throw new Error('Không tìm thấy phiên hoạt động.');

    if (!client || !botStatus.connected) {
        throw new Error('Discord Bot chưa kết nối.');
    }

    const typeDefaultCh = getDefaultChannelForEventType(session.event_type);
    const channelId = (options.channelId || '').trim() || typeDefaultCh || session.channel_id;
    if (!channelId) {
        throw new Error(`Chưa cấu hình Kênh Discord cho ${session.event_type} để triệu tập.`);
    }

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
        throw new Error(`Không truy cập được kênh Discord ID: ${channelId}`);
    }

    const targetStatuses = Array.isArray(options.statuses) && options.statuses.length > 0
        ? options.statuses
        : ['going', 'sub', 'late'];

    const placeholders = targetStatuses.map(() => '?').join(',');
    const registered = db.prepare(`
        SELECT m.ign, m.discord_id, a.status
        FROM attendances a
        JOIN members m ON a.member_id = m.id
        WHERE a.session_id = ? AND a.status IN (${placeholders})
    `).all(sessionId, ...targetStatuses);

    const mentions = registered
        .filter(r => r.discord_id && /^\d{17,20}$/.test(r.discord_id) && !r.discord_id.startsWith('1000000000000000'))
        .map(r => `<@${r.discord_id}>`);

    const shouldPingRole = options.pingRole !== undefined ? Boolean(options.pingRole) : true;
    const roleMention = shouldPingRole ? await resolveRoleMentions(getSetting('event_role_id', '')) : '';
    const customMsg = String(options.customMessage || session.ping_message || '').trim();

    const defaultMsg = `🔔 **Tới giờ rồi anh em ơi! ${session.event_type} — ${session.title}**\nAnh em vào Voice Discord và lên map tập trung giúp mình nhé, cả nhà đang chờ đủ quân để xuất phát 💪`;
    const bodyText = customMsg || defaultMsg;

    if (options.customMessage !== undefined) {
        db.prepare('UPDATE sessions SET ping_message = ? WHERE id = ?').run(customMsg, sessionId);
    }

    const namesFallback = registered.map(r => r.ign).slice(0, 35).join(', ');
    let mentionFooter = '';
    if (mentions.length > 0) {
        mentionFooter = `${roleMention ? roleMention + ' ' : ''}${mentions.join(' ')}`;
    } else if (registered.length > 0) {
        mentionFooter = `${roleMention ? roleMention + '\n' : ''}👥 **Danh sách triệu tập (${registered.length} thành viên):** ${namesFallback}${registered.length > 35 ? '...' : ''}`;
    } else if (roleMention) {
        mentionFooter = roleMention;
    }

    const finalContent = [bodyText, mentionFooter].filter(Boolean).join('\n').slice(0, 1990);

    await channel.send({
        content: finalContent
    });

    db.prepare('UPDATE sessions SET pinged = 1 WHERE id = ?').run(sessionId);
    return { count: registered.length };
}

async function sendLineupImageToDiscord({ channelId, imageBuffer, fileName, preset, includeSubTeams, pingEventRole, customMessage }) {
    if (!client || !botStatus.connected) {
        throw new Error('Discord Bot chưa kết nối.');
    }

    let lineupEventType = 'Bang Chiến';
    if (preset?.session_id) {
        const linkedSess = db.prepare('SELECT event_type FROM sessions WHERE id = ?').get(preset.session_id);
        if (linkedSess?.event_type) lineupEventType = linkedSess.event_type;
    } else if (/scrim/i.test(`${preset?.name || ''} ${preset?.date_label || ''}`)) {
        lineupEventType = 'Scrim';
    }

    const targetChannelId = (channelId || '').trim()
        || getDefaultChannelForEventType(lineupEventType)
        || getSetting('default_lineup_channel_id', '')
        || getSetting('default_attendance_channel_id', '');
    if (!targetChannelId) {
        throw new Error(`Vui lòng chọn kênh Discord cho ${lineupEventType} trong mục Cấu hình để gửi ảnh đội hình.`);
    }

    const channel = await client.channels.fetch(targetChannelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
        throw new Error(`Không tìm thấy kênh Discord (${targetChannelId}) hoặc Bot thiếu quyền gửi ảnh.`);
    }

    const safeName = fileName || 'bang-chien-thuat-60vs60.png';
    const attachment = new AttachmentBuilder(imageBuffer, { name: safeName });

    const roleMention = pingEventRole ? await resolveRoleMentions(getSetting('event_role_id', '')) : '';
    const pingPrefix = roleMention ? `${roleMention} ` : '';
    const guildName = getSetting('guild_name', 'Luyện Hồn Tông');
    const cleanCustomMsg = String(customMessage || '').trim();
    const messageBody = cleanCustomMsg || '📢 **Đội hình mới ra lò rồi nè!** Anh em xem mình đang ở tổ nào, đánh combo gì và nghe lệnh Lead nào nha. Có gì thắc mắc cứ hỏi trong kênh nhé 🙌';

    const embed = new EmbedBuilder()
        .setColor(0x2563eb)
        .setTitle(`⚔️ [${guildName.toUpperCase()}] ${(preset?.name || 'BẢNG CHIẾN THUẬT 60VS60').toUpperCase()}`)
        .setDescription([
            preset?.date_label ? `📅 **Phiên:** \`${preset.date_label}\`` : '',
            preset?.notes ? `📢 **${preset.notes}**` : '',
            preset?.contact_note ? `💬 *${preset.contact_note}*` : ''
        ].filter(Boolean).join('\n') || 'Bảng phân công đội hình 10 tổ chính thức.')
        .setImage(`attachment://${safeName}`)
        .setFooter({ text: `${guildName} · Ảnh chiến thuật 2× sắc nét${includeSubTeams ? ' (Kèm tổ dự bị)' : ''}` })
        .setTimestamp();

    await channel.send({
        content: `${pingPrefix}${messageBody}`.slice(0, 1990),
        embeds: [embed],
        files: [attachment]
    });

    return { channelId: targetChannelId };
}

const CLASS_ROLE_ALIASES = {
    tovan: ['to van', 'tovan', 'to van dai de'],
    thiety: ['thiet y', 'thiety'],
    huyetha: ['huyet ha', 'huyetha'],
    thantuong: ['than tuong', 'thantuong'],
    toaimong: ['toai mong', 'toaimong'],
    cuulinh: ['cuu linh', 'cuulinh'],
    longngam: ['long ngam', 'longngam', 'luon dien', 'luondien'],
    huyenco: ['huyen co', 'huyenco']
};

function normalizeRoleSearchText(str) {
    return String(str || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .trim();
}

function detectClassIdFromMemberRoles(gm, classes) {
    for (const c of classes) {
        if (c.discord_role_id && gm.roles.cache.has(c.discord_role_id)) {
            return c.id;
        }
        const clsNorm = normalizeRoleSearchText(c.name);
        const aliases = [clsNorm, ...(CLASS_ROLE_ALIASES[c.code] || [])];
        const roleByName = gm.roles.cache.find(r => {
            const rNorm = normalizeRoleSearchText(r.name);
            return aliases.some(alias => alias && rNorm.includes(alias));
        });
        if (roleByName) {
            return c.id;
        }
    }
    return null;
}

async function fetchGuildSyncContext(options = {}) {
    if (!client || !botStatus.connected) {
        throw new Error('Discord Bot chưa kết nối.');
    }
    const guildId = getSetting('discord_guild_id', '');
    const guild = guildId
        ? await client.guilds.fetch(guildId).catch(() => null)
        : client.guilds.cache.first();

    if (!guild) {
        throw new Error('Bot chưa tham gia Server Discord nào hoặc Guild ID chưa đúng.');
    }

    let members;
    try {
        members = await guild.members.fetch();
    } catch (err) {
        if (guild.members.cache.size > 0) {
            members = guild.members.cache;
        } else {
            throw new Error('Không thể tải danh sách thành viên. Hãy bật quyền "Server Members Intent" trong mục Bot tại Discord Developer Portal.');
        }
    }

    const classes = db.prepare('SELECT * FROM classes ORDER BY sort_order').all();
    const defaultClassId = classes[0]?.id || 1;
    const forceAll = options.scope === 'all';

    // Liên kết trực tiếp với ô Role Ping Sự Kiện (hỗ trợ nhập tên Role như "Bang 1", ID Role, nhiều role cách nhau dấu phẩy)
    const rawFilterRole = (getSetting('event_role_id', '') || getSetting('member_role_id', '')).trim();
    const filterParts = rawFilterRole
        .split(/[,;\n]+/)
        .map(s => s.trim())
        .filter(Boolean);

    const hasConfiguredRoleFilter = filterParts.length > 0 && !filterParts.some(p => /^(?:@?everyone|@?here)$/i.test(p));
    const syncAllEveryone = forceAll || !hasConfiguredRoleFilter;
    const filterRoleIds = new Set();
    const matchedRoleNames = [];
    let matchedEveryoneRole = false;

    if (!syncAllEveryone) {
        const guildRoles = await guild.roles.fetch().catch(() => guild.roles.cache);
        for (const part of filterParts) {
            const mentionMatch = part.match(/^<@&(\d+)>$/);
            const exactId = mentionMatch ? mentionMatch[1] : (/^\d{15,22}$/.test(part) ? part : null);

            let foundRole = null;
            if (exactId && guildRoles) {
                foundRole = guildRoles.get(exactId) || null;
            }
            if (!foundRole && guildRoles) {
                const wantedName = part.replace(/^@/, '').trim().toLowerCase();
                foundRole = guildRoles.find(r => r.name.replace(/^@/, '').trim().toLowerCase() === wantedName) || null;
            }

            if (foundRole) {
                if (foundRole.id === guild.id) {
                    filterRoleIds.clear();
                    matchedRoleNames.length = 0;
                    matchedEveryoneRole = true;
                    break;
                }
                filterRoleIds.add(foundRole.id);
                matchedRoleNames.push(`@${foundRole.name}`);
            }
        }

        if (!matchedEveryoneRole && filterRoleIds.size === 0) {
            throw new Error(`Không tìm thấy Role "${rawFilterRole}" trong Server "${guild.name}". Vui lòng kiểm tra lại tên/ID Role trong mục Cấu hình!`);
        }
    }

    const matchedMembers = [];
    for (const [, gm] of members) {
        if (gm.user.bot) continue;
        if (filterRoleIds.size > 0 && !gm.roles.cache.some(r => filterRoleIds.has(r.id))) continue;
        matchedMembers.push(gm);
    }

    return {
        guild,
        classes,
        defaultClassId,
        matchedMembers,
        hasConfiguredRoleFilter,
        configuredRoleLabel: rawFilterRole || 'Toàn bộ Server',
        scope: syncAllEveryone ? 'all' : 'role',
        filterLabel: matchedRoleNames.length > 0 ? matchedRoleNames.join(', ') : 'Toàn bộ Server'
    };
}

// Quét danh sách Discord ở chế độ CHỈ ĐỌC (không sửa/ghi đè DB) để người dùng chọn đúng người muốn thêm
async function previewSyncMembersFromDiscord(options = {}) {
    const ctx = await fetchGuildSyncContext(options);
    const { guild, classes, defaultClassId, matchedMembers, filterLabel, scope, hasConfiguredRoleFilter, configuredRoleLabel } = ctx;
    const classById = new Map(classes.map(c => [c.id, c]));

    const existingMembers = db.prepare(`
        SELECT m.id, m.discord_id, m.ign, m.ingame_name, m.discord_username, m.class_id, m.role_in_guild,
               c.name AS class_name, c.code AS class_code, c.icon_url AS class_icon_url
        FROM members m
        LEFT JOIN classes c ON m.class_id = c.id
        WHERE m.is_active = 1
    `).all();

    const existingByDiscordId = new Map();
    const unlinkedMembers = [];
    for (const m of existingMembers) {
        const did = String(m.discord_id || '').trim();
        if (did && !did.startsWith('1000000000000000')) {
            existingByDiscordId.set(did, m);
        } else {
            unlinkedMembers.push(m);
        }
    }

    const claimedUnlinkedIds = new Set();
    let alreadySyncedCount = 0;
    const newCandidates = [];
    const linkCandidates = [];

    for (const gm of matchedMembers) {
        const discordId = gm.user.id;
        if (existingByDiscordId.has(discordId)) {
            alreadySyncedCount++;
            continue;
        }

        const suggestedIgn = (gm.nickname || gm.user.globalName || gm.user.username || '').trim();
        const discordUsername = gm.user.tag || gm.user.username;
        const avatarUrl = typeof gm.displayAvatarURL === 'function'
            ? gm.displayAvatarURL({ size: 64, extension: 'png' })
            : '';

        const matchedClassId = detectClassIdFromMemberRoles(gm, classes);
        const finalClassId = matchedClassId || defaultClassId;
        const cls = classById.get(finalClassId) || classes[0] || { id: defaultClassId, name: 'Chưa rõ', code: '', icon_url: '' };

        // Kiểm tra xem có thành viên nào trong danh sách hiện tại chưa gắn Discord ID trùng tên không
        const nameCandidates = [gm.nickname, gm.user.globalName, gm.user.username]
            .filter(Boolean)
            .map(s => String(s).trim().toLowerCase());

        const unlinkedHit = unlinkedMembers.find(m => {
            if (claimedUnlinkedIds.has(m.id)) return false;
            const mNames = [m.ingame_name, m.ign].filter(Boolean).map(s => String(s).trim().toLowerCase());
            return mNames.some(n => nameCandidates.includes(n));
        });

        if (unlinkedHit) {
            claimedUnlinkedIds.add(unlinkedHit.id);
            linkCandidates.push({
                member_id: unlinkedHit.id,
                existing_ign: unlinkedHit.ingame_name || unlinkedHit.ign,
                existing_class_id: unlinkedHit.class_id,
                existing_class_name: unlinkedHit.class_name || '',
                existing_class_code: unlinkedHit.class_code || '',
                existing_class_icon_url: unlinkedHit.class_icon_url || '',
                existing_role_in_guild: unlinkedHit.role_in_guild || 'Thành Viên',
                discord_id: discordId,
                discord_username: discordUsername,
                display_name: suggestedIgn,
                avatar_url: avatarUrl
            });
        } else {
            newCandidates.push({
                discord_id: discordId,
                discord_username: discordUsername,
                display_name: suggestedIgn,
                suggested_ign: suggestedIgn,
                class_id: cls.id,
                class_name: cls.name,
                class_code: cls.code,
                class_icon_url: cls.icon_url || '',
                detected_from_role: Boolean(matchedClassId),
                avatar_url: avatarUrl
            });
        }
    }

    newCandidates.sort((a, b) => String(a.suggested_ign || '').localeCompare(String(b.suggested_ign || ''), 'vi'));
    linkCandidates.sort((a, b) => String(a.existing_ign || '').localeCompare(String(b.existing_ign || ''), 'vi'));

    return {
        guildName: guild.name,
        filterLabel,
        scope,
        hasConfiguredRoleFilter,
        configuredRoleLabel,
        totalMatched: matchedMembers.length,
        existingTotalCount: existingMembers.length,
        alreadySyncedCount,
        newCandidates,
        linkCandidates
    };
}

async function syncMembersFromDiscord() {
    const ctx = await fetchGuildSyncContext({ scope: 'role' });
    const { guild, classes, defaultClassId, matchedMembers, filterLabel } = ctx;

    let added = 0;
    let updated = 0;

    for (const gm of matchedMembers) {
        const ign = gm.nickname || gm.user.globalName || gm.user.username;
        const discordUsername = gm.user.tag || gm.user.username;
        const matchedClassId = detectClassIdFromMemberRoles(gm, classes);

        let existing = db.prepare('SELECT id, class_id FROM members WHERE discord_id = ?').get(gm.user.id);

        // Chưa có ID thật: thử ghép với thành viên đã nhập sẵn trong danh sách theo tên nhân vật / tên Discord
        if (!existing) {
            const candidates = [gm.nickname, gm.user.globalName, gm.user.username]
                .filter(Boolean).map(s => s.trim().toLowerCase());
            const unlinked = db.prepare(`SELECT id, class_id, ign, ingame_name, discord_id FROM members WHERE discord_id = '' OR discord_id IS NULL OR discord_id LIKE '1000000000000000%'`).all();
            const hit = unlinked.find(m => {
                const mNames = [m.ingame_name, m.ign].filter(Boolean).map(s => String(s).trim().toLowerCase());
                return mNames.some(n => candidates.includes(n));
            });
            if (hit) {
                db.prepare('UPDATE members SET discord_id = ? WHERE id = ?').run(gm.user.id, hit.id);
                existing = { id: hit.id, class_id: hit.class_id };
            }
        }

        if (existing) {
            db.prepare('UPDATE members SET discord_username = ?, class_id = ? WHERE id = ?')
                .run(discordUsername, matchedClassId || existing.class_id, existing.id);
            updated++;
        } else {
            db.prepare('INSERT INTO members (discord_id, ign, ingame_name, discord_username, class_id, role_in_guild) VALUES (?, ?, ?, ?, ?, ?)')
                .run(gm.user.id, ign, ign, discordUsername, matchedClassId || defaultClassId, 'Thành Viên');
            added++;
        }
    }

    return {
        added,
        updated,
        guildName: guild.name,
        filterLabel
    };
}

async function handleButtonInteraction(interaction) {
    // 1. Xử lý Modal Submit (Gắn Tên Ingame hoặc Báo Off kèm lý do)
    if (interaction.isModalSubmit()) {
        const modalId = interaction.customId || '';
        if (modalId.startsWith('capy_modal_ign_')) {
            const sessionId = Number(modalId.replace('capy_modal_ign_', ''));
            const newIngame = (interaction.fields.getTextInputValue('ingame_name_input') || '').trim();
            if (!newIngame) {
                await interaction.reply({ content: '⚠️ Vui lòng nhập tên nhân vật hợp lệ.', ephemeral: true });
                return;
            }
            const member = bindIngameNameToDiscord(interaction.user.id, newIngame, {
                discordUsername: interaction.user.username
            });
            if (sessionId) {
                await postOrUpdateSessionOnDiscord(sessionId).catch(() => {});
            }
            await interaction.reply({
                content: `✅ Đã gắn Tên Ingame **${member.ingame_name || member.ign}** vào ID Discord \`${interaction.user.id}\` của bạn!`,
                ephemeral: true
            });
            return;
        }

        if (modalId.startsWith('capy_modal_off_')) {
            const sessionId = Number(modalId.replace('capy_modal_off_', ''));
            const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
            if (!session) {
                await interaction.reply({ content: '❌ Phiên điểm danh này không còn tồn tại.', ephemeral: true });
                return;
            }
            const reason = (interaction.fields.getTextInputValue('off_reason_input') || '').trim();
            const ingameInput = (interaction.fields.getTextInputValue('off_ingame_input') || '').trim();

            const fallbackName = interaction.member?.nickname || interaction.user.globalName || interaction.user.username;
            let member = db.prepare('SELECT * FROM members WHERE discord_id = ?').get(interaction.user.id);
            if (ingameInput) {
                member = bindIngameNameToDiscord(interaction.user.id, ingameInput, {
                    discordUsername: interaction.user.username
                });
            } else if (!member) {
                member = bindIngameNameToDiscord(interaction.user.id, fallbackName, {
                    discordUsername: interaction.user.username
                });
            }

            db.prepare(`
                INSERT INTO attendances (session_id, member_id, class_id, status, note, updated_at)
                VALUES (?, ?, ?, 'absent', ?, datetime('now', 'localtime'))
                ON CONFLICT(session_id, member_id) DO UPDATE SET
                    status = 'absent',
                    note = excluded.note,
                    updated_at = datetime('now', 'localtime')
            `).run(sessionId, member.id, member.class_id || 1, reason);

            db.prepare(`
                UPDATE lineup_slots
                SET member_id = NULL, is_team_leader = 0, is_overall_leader = 0
                WHERE member_id = ? AND team_id IN (
                    SELECT lt.id FROM lineup_teams lt
                    JOIN lineup_presets lp ON lt.preset_id = lp.id
                    WHERE lp.session_id = ?
                )
            `).run(member.id, sessionId);

            await postOrUpdateSessionOnDiscord(sessionId).catch(() => {});

            await interaction.reply({
                content: `🚫 Đã ghi nhận **Báo Off** cho **${member.ingame_name || member.ign}**${reason ? ` *(Lý do: ${reason})*` : ''}!`,
                ephemeral: true
            });
            return;
        }
        return;
    }

    if (!interaction.isButton()) return;
    const customId = interaction.customId || '';
    if (!customId.startsWith('capy_att_')) return;

    const parts = customId.split('_');
    const mode = parts[2];
    const sessionId = Number(parts[3]);
    const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);

    if (mode === 'ign') {
        const existingMember = db.prepare('SELECT * FROM members WHERE discord_id = ?').get(interaction.user.id);
        const currentIgn = existingMember?.ingame_name || existingMember?.ign || interaction.member?.nickname || interaction.user.globalName || interaction.user.username;

        const modal = new ModalBuilder()
            .setCustomId(`capy_modal_ign_${sessionId || 0}`)
            .setTitle('Gắn Tên Ingame với ID Discord');
        const ignInput = new TextInputBuilder()
            .setCustomId('ingame_name_input')
            .setLabel('Tên nhân vật trong game (Ingame)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('VD: Yang, Hana, Umine...')
            .setValue(String(currentIgn).slice(0, 60))
            .setRequired(true);
        modal.addComponents(new ActionRowBuilder().addComponents(ignInput));
        await interaction.showModal(modal);
        return;
    }

    if (!session) {
        await interaction.reply({ content: '❌ Phiên điểm danh này không còn tồn tại.', ephemeral: true });
        return;
    }
    if (session.status !== 'open') {
        await interaction.reply({ content: '🔒 Form điểm danh này đã đóng!', ephemeral: true });
        return;
    }

    if (mode === 'st' && parts[4] === 'absent') {
        const existingMember = db.prepare('SELECT * FROM members WHERE discord_id = ?').get(interaction.user.id);
        const currentIgn = existingMember?.ingame_name || existingMember?.ign || interaction.member?.nickname || interaction.user.globalName || interaction.user.username;

        const modal = new ModalBuilder()
            .setCustomId(`capy_modal_off_${sessionId}`)
            .setTitle(`Báo Off — ${session.title.slice(0, 30)}`);
        const ignInput = new TextInputBuilder()
            .setCustomId('off_ingame_input')
            .setLabel('Tên Ingame của bạn')
            .setStyle(TextInputStyle.Short)
            .setValue(String(currentIgn).slice(0, 60))
            .setRequired(true);
        const reasonInput = new TextInputBuilder()
            .setCustomId('off_reason_input')
            .setLabel('Lý do Báo Off (không bắt buộc)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('VD: Bận việc, đi làm, học bài...')
            .setRequired(false);
        modal.addComponents(
            new ActionRowBuilder().addComponents(ignInput),
            new ActionRowBuilder().addComponents(reasonInput)
        );
        await interaction.showModal(modal);
        return;
    }

    const discordUserId = interaction.user.id;
    const displayName = interaction.member?.nickname || interaction.user.globalName || interaction.user.username;
    const classes = db.prepare('SELECT * FROM classes ORDER BY sort_order').all();
    const defaultClassId = classes[0]?.id || 1;

    let member = db.prepare('SELECT * FROM members WHERE discord_id = ?').get(discordUserId);
    let chosenClassId = member ? member.class_id : defaultClassId;
    let chosenStatus = 'going';

    if (mode === 'cls') {
        chosenClassId = Number(parts[4]) || defaultClassId;
        chosenStatus = 'going';
    } else if (mode === 'st') {
        chosenStatus = parts[4] || 'sub';
    }

    if (!member) {
        member = bindIngameNameToDiscord(discordUserId, displayName, {
            discordUsername: interaction.user.username,
            classId: chosenClassId
        });
    } else if (mode === 'cls' && member.class_id !== chosenClassId) {
        db.prepare('UPDATE members SET class_id = ?, discord_username = ? WHERE id = ?')
            .run(chosenClassId, interaction.user.username, member.id);
    }

    db.prepare(`
        INSERT INTO attendances (session_id, member_id, class_id, status, note, updated_at)
        VALUES (?, ?, ?, ?, '', datetime('now', 'localtime'))
        ON CONFLICT(session_id, member_id) DO UPDATE SET
            class_id = excluded.class_id,
            status = excluded.status,
            note = CASE WHEN excluded.status != 'absent' THEN '' ELSE attendances.note END,
            updated_at = datetime('now', 'localtime')
    `).run(sessionId, member.id, chosenClassId, chosenStatus);

    const clsObj = classes.find(c => c.id === chosenClassId);
    const statusLabels = {
        going: `${clsObj?.emoji || '✅'} Tham gia chính thức (${clsObj ? clsObj.name : 'Hệ phái'})`,
        sub: '🔄 Dự bị sẵn sàng',
        late: '⏰ Online trễ',
        absent: '🚫 Báo Off'
    };

    const payload = buildSessionEmbedAndComponents(sessionId);
    await interaction.update({
        embeds: [payload.embed],
        components: payload.components
    });

    await interaction.followUp({
        content: `Đã ghi nhận điểm danh của **${member.ingame_name || member.ign}**: **${statusLabels[chosenStatus] || chosenStatus}**!\n*(Nếu tên Ingame chưa đúng, bấm nút **✏️ Gắn Tên Ingame** ngay bên dưới)*`,
        ephemeral: true
    }).catch(() => { });
}

function getVietnamNowIsoMinute() {
    return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16);
}

function startScheduler() {
    if (schedulerTimer) clearInterval(schedulerTimer);
    schedulerTimer = setInterval(async () => {
        try {
            const nowIso = getVietnamNowIsoMinute();

            const toClose = db.prepare(`
                SELECT id FROM sessions
                WHERE status = 'open' AND auto_close = 1 AND close_time != '' AND close_time <= ?
            `).all(nowIso);

            for (const s of toClose) {
                db.prepare("UPDATE sessions SET status = 'closed' WHERE id = ?").run(s.id);
                if (botStatus.connected) {
                    await postOrUpdateSessionOnDiscord(s.id).catch(() => { });
                }
            }

            const toOpen = db.prepare(`
                SELECT id FROM sessions
                WHERE status = 'scheduled' AND auto_post = 1 AND discord_message_id = ''
            `).all();

            for (const s of toOpen) {
                db.prepare("UPDATE sessions SET status = 'open' WHERE id = ?").run(s.id);
                if (botStatus.connected) {
                    await postOrUpdateSessionOnDiscord(s.id).catch(() => { });
                }
            }

            const toPing = db.prepare(`
                SELECT id FROM sessions
                WHERE auto_ping = 1 AND pinged = 0 AND start_time != '' AND start_time <= ?
            `).all(nowIso);

            for (const s of toPing) {
                if (botStatus.connected) {
                    await summonRegisteredMembersOnDiscord(s.id).catch(() => { });
                }
            }
        } catch (err) {
            console.error('Scheduler error:', err.message);
        }
    }, 30000);
}

async function initDiscordBot() {
    const token = (process.env.DISCORD_BOT_TOKEN || '').trim();
    const clientId = (process.env.DISCORD_CLIENT_ID || '1575842762459324516').trim();
    const inviteUrl = `https://discord.com/oauth2/authorize?client_id=${clientId}&permissions=268528704&scope=bot`;

    if (client) {
        try { await client.destroy(); } catch (_) { }
        client = null;
    }

    if (!token) {
        botStatus = {
            connected: false,
            username: '',
            tag: '',
            clientId,
            inviteUrl,
            guildName: '',
            memberCount: 0,
            lastError: 'Chưa cấu hình DISCORD_BOT_TOKEN trong file .env trên Server'
        };
        return botStatus;
    }

    const tryLoginWithIntents = async (intentsList) => {
        const c = new Client({ intents: intentsList });
        c.on('error', (err) => {
            console.error('Discord client error:', err?.message || err);
            botStatus.lastError = err?.message || 'Lỗi kết nối Discord Client';
        });
        c.on('shardError', (err) => {
            console.error('Discord shard error:', err?.message || err);
        });
        c.on('interactionCreate', async (interaction) => {
            try {
                await handleButtonInteraction(interaction);
            } catch (err) {
                console.error('Interaction error:', err);
            }
        });
        c.on('guildCreate', (guild) => {
            if (!getSetting('discord_guild_id', '').trim()) {
                setSetting('discord_guild_id', guild.id);
            }
            botStatus.guildName = guild.name;
            botStatus.guildId = guild.id;
            botStatus.memberCount = guild.memberCount;
        });
        await c.login(token);
        await new Promise((resolve) => {
            if (c.isReady()) return resolve();
            c.once('clientReady', resolve);
            setTimeout(resolve, 6000);
        });
        return c;
    };

    try {
        try {
            client = await tryLoginWithIntents([
                GatewayIntentBits.Guilds,
                GatewayIntentBits.GuildMessages,
                GatewayIntentBits.GuildMembers
            ]);
        } catch (firstErr) {
            if (String(firstErr.message || '').toLowerCase().includes('disallowed intents')) {
                client = await tryLoginWithIntents([
                    GatewayIntentBits.Guilds,
                    GatewayIntentBits.GuildMessages
                ]);
            } else {
                throw firstErr;
            }
        }

        const guildId = getSetting('discord_guild_id', '').trim();
        const guild = (guildId && client.guilds.cache.get(guildId)) || client.guilds.cache.first();
        if (guild && !guildId) {
            setSetting('discord_guild_id', guild.id);
        }

        botStatus = {
            connected: true,
            username: client.user?.username || 'Luyện Hồn Tông',
            tag: client.user?.tag || client.user?.username || 'Bot#0000',
            clientId: client.user?.id || clientId,
            inviteUrl: `https://discord.com/oauth2/authorize?client_id=${client.user?.id || clientId}&permissions=268528704&scope=bot`,
            guildName: guild ? guild.name : 'Chưa mời vào Server',
            guildId: guild ? guild.id : guildId,
            memberCount: guild ? guild.memberCount : 0,
            lastError: ''
        };

        // Tự động tải 8 Icon Hệ Phái PNG lên Discord Application Emojis + cập nhật Avatar Bot
        await syncDiscordApplicationEmojis();

        // Tự động làm mới các Form điểm danh đang mở trên Discord để cập nhật Icon Hệ Phái & Logo mới nhất
        const activeDiscordSessions = db.prepare(`
            SELECT id FROM sessions
            WHERE status = 'open' AND discord_message_id != ''
        `).all();
        for (const s of activeDiscordSessions) {
            await postOrUpdateSessionOnDiscord(s.id).catch((e) => {
                console.error(`Auto-refresh Discord session #${s.id} warning:`, e.message);
            });
        }
    } catch (err) {
        botStatus = {
            connected: false,
            username: '',
            tag: '',
            clientId,
            inviteUrl,
            guildName: '',
            memberCount: 0,
            lastError: err.message || 'Không thể đăng nhập Discord Bot Token'
        };
    }

    return botStatus;
}

async function getGuildTextChannels() {
    if (!client || !botStatus.connected) return [];
    const guildId = getSetting('discord_guild_id', '').trim();
    const guild = (guildId && client.guilds.cache.get(guildId)) || client.guilds.cache.first();
    if (!guild) return [];

    const channels = await guild.channels.fetch().catch(() => null);
    if (!channels) return [];

    const result = [];
    for (const [, ch] of channels) {
        if (ch && ch.isTextBased() && !ch.isThread()) {
            result.push({ id: ch.id, name: ch.name });
        }
    }
    return result;
}

startScheduler();

module.exports = {
    initDiscordBot,
    getBotStatus: () => botStatus,
    getGuildTextChannels,
    postOrUpdateSessionOnDiscord,
    summonRegisteredMembersOnDiscord,
    sendLineupImageToDiscord,
    previewSyncMembersFromDiscord,
    syncMembersFromDiscord,
    buildSessionEmbedAndComponents
};

