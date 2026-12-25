// Điều Binh 60vs60 — Pure Light Mode Studio & Dynamic Group Merge/Split Controller
const state = {
    currentTab: 'lineup',
    data: null,
    selectedSessionId: null,
    sessionDetail: null,
    showPoolDrawer: false,
    showSubTeams: false, // Thu gọn dự bị mặc định để vừa mở trang thấy 100% Full Bảng 60vs60 trên 1 màn hình!
    settingsSubTab: 'classes', // 'classes' | 'combos' | 'discord' | 'security'
    collapsedGroups: {}, // Cho phép thu gọn / mở rộng từng nhóm
    poolFilterRole: 'ALL',
    poolFilterStatus: 'UNASSIGNED',
    poolSearch: '',
    memberFilterClassId: 'ALL',
    memberSearch: ''
};

// Bảng màu Daylight Pastel độ tương phản cao, dịu mắt (Tuyệt đối không dùng màu neon hoặc chữ trắng trên nền sáng)
const DAYLIGHT_PALETTE = {
    tovan: { bg: '#fce7f3', text: '#831843', bar: '#ec4899', border: '#fbcfe8', iconBg: '#831843' },
    thiety: { bg: '#fef3c7', text: '#78350f', bar: '#d97706', border: '#fde68a', iconBg: '#451a03' },
    huyetha: { bg: '#fee2e2', text: '#7f1d1d', bar: '#dc2626', border: '#fecaca', iconBg: '#450a0a' },
    thantuong: { bg: '#dbeafe', text: '#1e3a8a', bar: '#2563eb', border: '#bfdbfe', iconBg: '#172554' },
    toaimong: { bg: '#e0f2fe', text: '#0c4a6e', bar: '#0284c7', border: '#bae6fd', iconBg: '#082f49' },
    cuulinh: { bg: '#f3e8ff', text: '#581c87', bar: '#9333ea', border: '#e9d5ff', iconBg: '#3b0764' },
    longngam: { bg: '#ccfbf1', text: '#134e4a', bar: '#0d9488', border: '#99f6e4', iconBg: '#042f2e' },
    huyenco: { bg: '#ffedd5', text: '#7c2d12', bar: '#ea580c', border: '#fed7aa', iconBg: '#431407' }
};

function getClassPalette(codeOrObj) {
    const code = (codeOrObj && typeof codeOrObj === 'object') ? (codeOrObj.code || codeOrObj.classCode) : codeOrObj;
    const base = DAYLIGHT_PALETTE[code] || DAYLIGHT_PALETTE.thantuong;
    if (codeOrObj && typeof codeOrObj === 'object') {
        const rawBg = (codeOrObj.bg_hex || codeOrObj.classBgHex || '').toLowerCase();
        // Nếu DB còn lưu mã màu neon cũ (#00ffff, #00ff00, #ffff00, #e06666) thì ưu tiên bảng màu dịu mới
        const isLegacyHarsh = ['#00ffff', '#00ff00', '#ffff00', '#e06666'].includes(rawBg);
        return {
            bg: isLegacyHarsh ? base.bg : (codeOrObj.bg_hex || codeOrObj.classBgHex || base.bg),
            text: isLegacyHarsh ? base.text : (codeOrObj.text_hex || codeOrObj.classTextHex || base.text),
            bar: codeOrObj.hex_color || codeOrObj.classHexColor || base.bar,
            border: base.border,
            iconBg: base.iconBg
        };
    }
    const cls = (state.data?.classes || []).find(c => c.code === code);
    if (cls) {
        const rawBg = (cls.bg_hex || '').toLowerCase();
        const isLegacyHarsh = ['#00ffff', '#00ff00', '#ffff00', '#e06666'].includes(rawBg);
        return {
            bg: isLegacyHarsh ? base.bg : (cls.bg_hex || base.bg),
            text: isLegacyHarsh ? base.text : (cls.text_hex || base.text),
            bar: cls.hex_color || base.bar,
            border: base.border,
            iconBg: base.iconBg
        };
    }
    return base;
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    const style = type === 'error'
        ? 'bg-rose-600 text-white border-rose-700'
        : 'bg-slate-900 text-white border-blue-500';
    el.className = `gh-toast-in pointer-events-auto flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border-l-4 shadow-lg text-xs font-semibold ${style}`;
    el.innerHTML = `<span>${escapeHtml(message)}</span><button onclick="this.parentElement.remove()" class="opacity-70 hover:opacity-100">✕</button>`;
    container.appendChild(el);
    setTimeout(() => { if (el.parentElement) el.remove(); }, 3200);
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function openAdminSecurityTab() {
    state.settingsSubTab = 'security';
    switchTab('settings');
}

function openModal(html, maxWidthClass = 'max-w-2xl') {
    const backdrop = document.getElementById('modal-backdrop');
    const content = document.getElementById('modal-content');
    content.className = `bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl w-full p-5 sm:p-6 relative ${maxWidthClass}`;
    content.innerHTML = html;
    backdrop.classList.remove('hidden');
    backdrop.classList.add('flex');
}

function closeModal() {
    const backdrop = document.getElementById('modal-backdrop');
    backdrop.classList.add('hidden');
    backdrop.classList.remove('flex');
}

document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
});

async function apiFetch(url, options = {}) {
    const resp = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 401 && !url.includes('/api/auth/login')) {
        showLoginGate();
        throw new Error(data.error || 'Vui lòng đăng nhập tài khoản Admin.');
    }
    if (!resp.ok) {
        throw new Error(data.error || data.message || `Lỗi HTTP ${resp.status}`);
    }
    return data;
}

function showLoginGate(authInfo = {}) {
    const overlay = document.getElementById('login-overlay');
    if (!overlay) return;
    if (authInfo.guildLogoUrl) {
        const lg = document.getElementById('login-guild-logo');
        if (lg) lg.src = authInfo.guildLogoUrl;
    }
    if (authInfo.guildName) {
        const gn = document.getElementById('login-guild-name');
        if (gn) gn.textContent = authInfo.guildName;
    }
    overlay.classList.remove('hidden');
    overlay.classList.add('flex');
}

function hideLoginGate(username) {
    const overlay = document.getElementById('login-overlay');
    if (overlay) {
        overlay.classList.add('hidden');
        overlay.classList.remove('flex');
    }
    const adminBadge = document.getElementById('nav-admin-username');
    if (adminBadge && username) {
        adminBadge.textContent = `👤 ${username}`;
    }
}

function toggleLoginPasswordVisibility() {
    const inp = document.getElementById('login-password');
    const btn = document.getElementById('toggle-pass-btn');
    if (!inp) return;
    if (inp.type === 'password') {
        inp.type = 'text';
        if (btn) btn.textContent = 'Ẩn';
    } else {
        inp.type = 'password';
        if (btn) btn.textContent = 'Hiện';
    }
}

async function submitAdminLogin(e) {
    e.preventDefault();
    const errBox = document.getElementById('login-error-box');
    if (errBox) errBox.classList.add('hidden');

    const username = document.getElementById('login-username')?.value?.trim() || '';
    const password = document.getElementById('login-password')?.value || '';
    const remember = document.getElementById('login-remember')?.checked ?? true;

    try {
        const res = await apiFetch('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ username, password, remember })
        });
        hideLoginGate(res.username);
        await loadBootstrap(false);
        showToast(`Chào mừng Quản trị viên "${res.username}"!`);
    } catch (err) {
        if (errBox) {
            errBox.textContent = err.message;
            errBox.classList.remove('hidden');
        }
    }
}

async function logoutAdmin() {
    await fetch('/api/auth/logout', { method: 'POST' });
    const status = await fetch('/api/auth/status').then(r => r.json()).catch(() => ({}));
    showLoginGate(status);
    showToast('Đã đăng xuất tài khoản Admin.');
}

async function loadBootstrap(preserveActivePreset = true) {
    const prevPresetId = preserveActivePreset && state.data?.activeBoard?.presetId;
    const data = await apiFetch('/api/bootstrap');
    state.data = data;

    if (prevPresetId && data.activeBoard?.presetId !== prevPresetId) {
        try {
            state.data.activeBoard = await apiFetch(`/api/lineup/${prevPresetId}`);
        } catch (_) { }
    }

    const dl = document.getElementById('combo-presets-list');
    if (dl && data.skills) {
        dl.innerHTML = data.skills.map(s => `<option value="${escapeHtml(s.name)}">${escapeHtml(s.category)}</option>`).join('');
    }

    updateTopHeaderInfo();
    renderCurrentTab();
}

function updateTopHeaderInfo() {
    if (!state.data) return;
    const { settings, botStatus, activeBoard, members } = state.data;
    const gName = settings.guild_name || 'Luyện Hồn Tông';
    document.getElementById('nav-guild-name').textContent = gName;
    document.title = `${gName} — Bảng Chiến Thuật & Điểm Danh 60vs60`;

    const sloganEl = document.getElementById('nav-guild-slogan');
    if (sloganEl) sloganEl.textContent = settings.guild_slogan || 'Bảng Chiến Thuật Trụ & DEF';

    // Logo cố định mặc định của Luyện Hồn Tông (không cho thay đổi)
    const logoUrl = '/images/guild-logo.png';
    const logoEl = document.getElementById('nav-guild-logo');
    if (logoEl) logoEl.src = logoUrl;
    const favEl = document.getElementById('app-favicon');
    if (favEl) favEl.href = logoUrl;

    const bLineup = document.getElementById('nav-badge-lineup');
    if (bLineup && activeBoard) bLineup.textContent = `${activeBoard.mainFilled}/60`;

    const bMem = document.getElementById('nav-badge-members');
    if (bMem && members) bMem.textContent = String(members.length);

    const dot = document.getElementById('bot-status-dot');
    const txt = document.getElementById('bot-status-text');
    if (botStatus && botStatus.connected) {
        dot.className = 'w-2 h-2 rounded-full bg-emerald-500 animate-pulse';
        txt.textContent = `Bot: ${botStatus.username}`;
    } else {
        dot.className = 'w-2 h-2 rounded-full bg-amber-500';
        txt.textContent = 'Bot: Offline';
    }

    const passWarn = document.getElementById('default-pass-warning');
    if (passWarn) {
        passWarn.classList.toggle('hidden', !state.data.usingDefaultPassword);
    }
}

function switchTab(tabName) {
    state.currentTab = tabName;
    document.querySelectorAll('.tab-view').forEach(el => el.classList.add('hidden'));
    const target = document.getElementById(`tab-${tabName}`);
    if (target) target.classList.remove('hidden');

    document.querySelectorAll('.nav-tab-btn').forEach(btn => {
        const isAct = btn.dataset.tabBtn === tabName;
        btn.className = isAct
            ? 'nav-tab-btn px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 bg-white text-blue-600 shadow-2xs cursor-pointer'
            : 'nav-tab-btn px-3 py-1 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 text-slate-600 hover:text-slate-900 hover:bg-white/60 cursor-pointer';
    });

    document.querySelectorAll('.mobile-nav-btn').forEach(btn => {
        const isAct = btn.dataset.mobileTab === tabName;
        btn.className = isAct
            ? 'mobile-nav-btn flex flex-col items-center justify-center gap-0.5 text-[10px] font-extrabold text-blue-600 bg-blue-50/70 cursor-pointer'
            : 'mobile-nav-btn flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer';
    });

    window.scrollTo({ top: 0, behavior: 'instant' });
    renderCurrentTab();
}

function renderCurrentTab() {
    if (!state.data) return;
    if (state.currentTab === 'lineup') renderLineupBuilder();
    else if (state.currentTab === 'schedule') renderScheduleTab();
    else if (state.currentTab === 'members') renderMembersTab();
    else if (state.currentTab === 'analytics') renderAnalyticsTab();
    else if (state.currentTab === 'settings') renderSettingsTab();
}

// ======================== 1. BẢNG CHIẾN THUẬT 60VS60 (FULL-VIEWPORT + GỘP/TÁCH NHÓM) ========================

function renderLineupBuilder() {
    const { presets, sessions, classes, activeBoard } = state.data;
    const el = document.getElementById('tab-lineup');

    const presetOptions = presets.map(p =>
        `<option value="${p.id}" ${p.id === activeBoard.presetId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
    ).join('');

    const sessionOptions = `<option value="">Nguồn: Toàn bộ quân số</option>` + sessions.map(s =>
        `<option value="${s.id}" ${s.id === activeBoard.sessionId ? 'selected' : ''}>${escapeHtml(s.title)} (${s.going_count}/60)</option>`
    ).join('');

    // Thanh chú giải 8 Hệ phái gọn đẹp trên 1 dòng
    const classPillsHtml = classes.map(c => {
        const countInMain = activeBoard.mainTeams.reduce((acc, t) =>
            acc + t.slots.filter(s => s.isOccupied && Number(s.classId) === c.id).length, 0);
        const pal = getClassPalette(c.code);
        return `
            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold"
                  style="background:${pal.bg}; color:${pal.text}; border-color:${pal.border}">
                <img src="${escapeHtml(c.icon_url)}" class="w-3.5 h-3.5 object-contain">
                <span>${escapeHtml(c.name)}</span>
                <span class="font-mono">${countInMain}</span>
            </span>
        `;
    }).join('');

    // Hàm vẽ 1 cột Team bên trong 1 Khối Nhóm (Group Box)
    const renderTeamColumnInsideGroup = (team, isMultiTeamGroup, totalInGroup) => {
        const slotsHtml = (team.slots || []).map(slot => {
            if (!slot.isOccupied) {
                return `
                    <div class="slot-row">
                        <div data-drop-slot="true"
                             data-team-id="${team.teamId}"
                             data-slot-index="${slot.slotIndex}"
                             onclick="openQuickPickMemberModal(${team.teamId}, ${slot.slotIndex})"
                             title="Kéo thả hoặc Click để chọn thành viên"
                             class="border-r border-slate-200 px-2 flex items-center justify-between text-[11px] text-slate-400 hover:bg-blue-50 hover:text-blue-600 cursor-pointer transition">
                            <span class="font-mono text-[10px]">#${slot.slotIndex + 1}</span>
                            <span class="text-[10px] font-semibold">+Chọn</span>
                        </div>
                        <div>
                            <input type="text"
                                   list="combo-presets-list"
                                   value="${escapeHtml(slot.roleTask || '')}"
                                   placeholder="Combo / Nhiệm vụ..."
                                   onchange="updateSlotRoleTask(${team.teamId}, ${slot.slotIndex}, this.value)"
                                   class="combo-input">
                        </div>
                    </div>
                `;
            }

            const pal = getClassPalette(slot.classCode);
            return `
                <div class="slot-row group">
                    <!-- Cột Trái: Tên Nhân Vật Tô Màu Pastel Hệ Phái + Vạch Màu 3.5px + Icon Nền Tương Phản -->
                    <div draggable="true"
                         data-drag-type="team-slot"
                         data-team-id="${team.teamId}"
                         data-slot-index="${slot.slotIndex}"
                         data-drop-slot="true"
                         onclick="openQuickPickMemberModal(${team.teamId}, ${slot.slotIndex})"
                         title="${escapeHtml(slot.displayName)} (${escapeHtml(slot.className)}) — Kéo đổi chỗ hoặc Click để đổi người/gán Lead"
                         style="background-color:${pal.bg}; color:${pal.text}; border-left: 4px solid ${pal.bar}"
                         class="border-r border-slate-200/90 px-1.5 flex items-center justify-between gap-1 cursor-grab active:cursor-grabbing select-none overflow-hidden relative">
                        <div class="flex items-center gap-1.5 min-w-0">
                            <span class="w-4 h-4 rounded flex items-center justify-center shrink-0 shadow-2xs" style="background:${pal.iconBg}">
                                <img src="${escapeHtml(slot.classIconUrl)}" class="w-3 h-3 object-contain">
                            </span>
                            <span class="text-[11.5px] font-bold truncate leading-none">
                                ${slot.isOverallLeader ? '👑 ' : ''}${slot.isTeamLeader ? '⭐ ' : ''}${escapeHtml(slot.displayName)}
                            </span>
                        </div>
                        <button onclick="event.stopPropagation(); clearSingleSlot(${team.teamId}, ${slot.slotIndex})"
                                title="Xóa khỏi vị trí"
                                class="opacity-0 group-hover:opacity-100 w-4 h-4 rounded bg-black/20 hover:bg-rose-600 text-white text-[9px] flex items-center justify-center transition cursor-pointer shrink-0">✕</button>
                    </div>

                    <!-- Cột Phải: Combo Kỹ Năng / Nhiệm Vụ (Sửa trực tiếp 1-click) -->
                    <div class="bg-white">
                        <input type="text"
                               list="combo-presets-list"
                               value="${escapeHtml(slot.roleTask || '')}"
                               placeholder="Combo / Nhiệm vụ..."
                               onchange="updateSlotRoleTask(${team.teamId}, ${slot.slotIndex}, this.value)"
                               class="combo-input">
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div class="flex flex-col min-w-0">
                <!-- Sub-header Tên Team (2 cột: Team X | Combo / Nhiệm vụ) -->
                <div class="h-[25px] grid grid-template-columns-[44%_56%] bg-slate-50 border-t border-slate-200 text-[11px]" style="display:grid; grid-template-columns:44% 56%">
                    <div class="border-r border-slate-200 px-2 flex items-center justify-between gap-1">
                        <button onclick="renameTeamPrompt(${team.teamId}, '${escapeHtml(team.teamName)}', '${escapeHtml(team.zoneLabel)}')"
                                title="Đổi tên Team"
                                class="font-extrabold text-slate-800 hover:text-blue-600 truncate cursor-pointer">
                            ${escapeHtml(team.teamName)}
                        </button>
                        ${isMultiTeamGroup ? `
                            <button onclick="splitSingleTeamFromGroup(${team.teamId})"
                                    title="Tách riêng ${escapeHtml(team.teamName)} ra khỏi nhóm gộp này"
                                    class="text-[10px] font-bold text-slate-400 hover:text-rose-600 px-1 rounded hover:bg-rose-50 transition cursor-pointer">
                                Tách
                            </button>
                        ` : `<span class="font-mono text-[10px] text-slate-400">${team.occupiedCount}/6</span>`}
                    </div>
                    <div class="px-2 flex items-center justify-between text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        <span>Combo / Nhiệm vụ</span>
                        ${isMultiTeamGroup ? `<span class="font-mono">${team.occupiedCount}/6</span>` : ''}
                    </div>
                </div>

                <!-- 6 Dòng Thành Viên -->
                ${slotsHtml}
            </div>
        `;
    };

    // Hàm vẽ 1 Hàng 5 Team với cơ chế GỘP NHÓM (Merge) & TÁCH NHÓM (Split) động!
    const renderFiveTeamRowWithDynamicGroups = (teamsSlice, rowIdx) => {
        const runs = window.guildHubLineup.computeGroupRuns(teamsSlice);

        const groupBoxesHtml = runs.map((run, runIdx) => {
            const isTru = run.zoneColor === 'tru';
            const isCustom = run.zoneColor === 'custom';
            const boxClass = isTru ? 'group-tru' : isCustom ? 'group-custom' : 'group-def';
            const headerBg = isTru
                ? 'bg-gradient-to-r from-amber-100 via-amber-50 to-amber-100/70 text-amber-950 border-b border-amber-300'
                : isCustom
                    ? 'bg-gradient-to-r from-indigo-100 via-indigo-50 to-indigo-100/70 text-indigo-950 border-b border-indigo-300'
                    : 'bg-gradient-to-r from-emerald-100 via-emerald-50 to-emerald-100/70 text-emerald-950 border-b border-emerald-300';

            const groupFilled = run.teams.reduce((acc, t) => acc + (t.occupiedCount || 0), 0);
            const groupCap = run.teams.length * 6;
            const groupKey = `row${rowIdx}_run${runIdx}_${run.zoneLabel}`;
            const isCollapsed = Boolean(state.collapsedGroups[groupKey]);

            const nextRun = runs[runIdx + 1];
            const teamIdsJson = JSON.stringify(run.teams.map(t => t.id || t.teamId));
            const mergedWithNextIdsJson = nextRun
                ? JSON.stringify([...run.teams.map(t => t.teamId), ...nextRun.teams.map(t => t.teamId)])
                : null;

            return `
                <div class="tactical-group-box ${boxClass}" style="--group-span: ${run.span}">
                    <!-- Thanh Tiêu Đề Nhóm (Có nút Đổi Tên Nhóm, Gộp Nhóm Kế Tiếp, Tách Nhóm, Thu Gọn) -->
                    <div class="min-h-[30px] py-1 px-2.5 ${headerBg} flex flex-wrap items-center justify-between gap-1.5 select-none">
                        <div class="flex items-center gap-1.5 min-w-0">
                            <button onclick="toggleCollapseGroup('${escapeHtml(groupKey)}')"
                                    title="Thu gọn / Mở rộng nhóm này"
                                    class="w-4 h-4 rounded hover:bg-black/10 flex items-center justify-center text-[10px] font-bold cursor-pointer">
                                ${isCollapsed ? '▶' : '▼'}
                            </button>
                            <button onclick="renameGroupZonePrompt(${teamIdsJson}, '${escapeHtml(run.zoneLabel)}', '${escapeHtml(run.zoneColor)}')"
                                    title="Bấm để đổi tên Nhóm hoặc màu Nhóm"
                                    class="text-xs font-extrabold tracking-tight truncate hover:underline cursor-pointer">
                                ${escapeHtml(run.zoneLabel.toUpperCase())}
                            </button>
                            <span class="font-mono text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-white/70 text-slate-700 shrink-0">
                                ${groupFilled}/${groupCap}
                            </span>
                            ${(() => {
                    const gLead = run.teams.map(t => t.zoneLead).find(Boolean) || '';
                    return gLead
                        ? `<span title="Lead đoàn ${escapeHtml(run.zoneLabel)}" class="text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-amber-100/90 text-amber-950 border border-amber-300/80 truncate max-w-[110px]">👑 ${escapeHtml(gLead)}</span>`
                        : '';
                })()}
                        </div>

                        <!-- Cụm nút Gộp (Merge) & Tách (Split) trực quan -->
                        <div class="flex items-center gap-1 shrink-0">
                            ${run.span > 1 ? `
                                <button onclick="splitGroupTeams(${teamIdsJson})"
                                        title="Tách nhóm gộp (${run.span} tổ) này thành các tổ rời nhau"
                                        class="px-1.5 py-0.5 rounded bg-white/80 hover:bg-white text-slate-700 hover:text-rose-600 border border-black/10 text-[10px] font-bold transition flex items-center gap-0.5 cursor-pointer">
                                    <span>✂️</span><span>Tách (${run.span})</span>
                                </button>
                            ` : ''}
                            ${nextRun ? `
                                <button onclick="mergeAdjacentGroups(${mergedWithNextIdsJson}, '${escapeHtml(run.zoneLabel)}', '${escapeHtml(nextRun.zoneLabel)}', '${escapeHtml(run.zoneColor)}')"
                                        title="Gộp nhóm '${escapeHtml(run.zoneLabel)}' với nhóm '${escapeHtml(nextRun.zoneLabel)}' bên phải thành 1 khối chung"
                                        class="px-1.5 py-0.5 rounded bg-white/80 hover:bg-white text-slate-700 hover:text-blue-600 border border-black/10 text-[10px] font-bold transition flex items-center gap-0.5 cursor-pointer">
                                    <span>🔗</span><span>Gộp →</span>
                                </button>
                            ` : ''}
                        </div>
                    </div>

                    <!-- Các cột Team bên trong Nhóm -->
                    ${!isCollapsed ? `
                        <div class="tactical-group-teams" data-span="${run.span}" style="--group-span: ${run.span}">
                            ${run.teams.map(t => renderTeamColumnInsideGroup(t, run.span > 1, run.span)).join('')}
                        </div>
                    ` : `
                        <div onclick="toggleCollapseGroup('${escapeHtml(groupKey)}')" class="py-2 px-3 text-center text-xs font-semibold text-slate-400 hover:text-slate-600 cursor-pointer bg-slate-50/50">
                            Đang thu gọn ${run.span} tổ (${run.teams.map(t => t.teamName).join(' · ')}) — Bấm để mở rộng
                        </div>
                    `}
                </div>
            `;
        }).join('');

        return `
            <div class="tactical-row-grid">
                ${groupBoxesHtml}
            </div>
        `;
    };

    const isSessionLinked = Boolean(activeBoard.sessionId);
    const isPoolSessionActive = Boolean(activeBoard.isPoolSessionActive);
    const eligiblePool = (activeBoard.pool || []).filter(m => isEligibleForPoolDrawer(m, activeBoard));
    const unassignedCount = eligiblePool.filter(m => !m.isAssigned).length;
    const filteredPool = getFilteredPoolMembers(activeBoard.pool || [], activeBoard);

    const poolSessionOpts = `<option value="" ${!isSessionLinked ? 'selected' : ''}>🔓 Không gắn phiên (Hiển thị đầy đủ)</option>` + sessions.map(s =>
        `<option value="${s.id}" ${Number(s.id) === Number(activeBoard.sessionId) ? 'selected' : ''}>${s.status === 'open' ? '🟢' : '🔴'} [${escapeHtml(s.event_type)}] ${escapeHtml(s.title)}</option>`
    ).join('');

    const poolModeBadgeHtml = isPoolSessionActive
        ? `<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold" title="Bảng đang gắn phiên mở: chỉ hiện Đã ĐK + Dự bị, ẩn Không ĐK và Báo Off">🟢 Theo phiên · Chỉ hiện Đã ĐK + Dự bị</span>`
        : (isSessionLinked
            ? `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold" title="Phiên gắn với bảng đã đóng: hiển thị đầy đủ toàn bộ thành viên">🔴 Phiên đã đóng · Hiển thị đầy đủ</span>`
            : `<span class="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold" title="Bảng tự do không gắn phiên cố định: hiển thị đầy đủ toàn bộ quân số Bang hội">🔓 Không gắn phiên · Hiển thị đầy đủ</span>`);

    const poolDrawerHtml = state.showPoolDrawer ? `
        <div data-drop-pool="true" class="bg-white rounded-xl border-2 border-blue-400 shadow-md p-2.5 space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="text-xs font-extrabold text-slate-900">Kho Thành Viên Chờ Điều Động (<span id="pool-drawer-count">${filteredPool.length}</span>)</span>
                    ${poolModeBadgeHtml}
                    <span class="text-[11px] text-slate-500 hidden xl:inline">Kéo thả xuống vị trí bất kỳ hoặc bấm dấu +</span>
                </div>
                <div class="flex flex-wrap items-center gap-1.5">
                    <input type="text"
                           id="pool-search-input"
                           value="${escapeHtml(state.poolSearch)}"
                           oninput="state.poolSearch = this.value; updatePoolDrawerOnly()"
                           placeholder="Tìm tên..."
                           class="rounded-lg border border-slate-300 px-2.5 py-1 text-xs focus:outline-none focus:border-blue-500">
                    <select onchange="state.poolFilterStatus = this.value; updatePoolDrawerOnly()" class="rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold">
                        <option value="UNASSIGNED" ${state.poolFilterStatus === 'UNASSIGNED' ? 'selected' : ''}>Chưa xếp (${unassignedCount})</option>
                        <option value="ALL" ${state.poolFilterStatus === 'ALL' ? 'selected' : ''}>${isPoolSessionActive ? `Tất cả ĐK + Dự bị (${eligiblePool.length})` : `Tất cả (${eligiblePool.length})`}</option>
                    </select>
                    <button onclick="openAddExternalModal()" class="px-2.5 py-1 rounded-lg bg-purple-100 hover:bg-purple-200 text-purple-800 text-xs font-bold cursor-pointer">+ Ngoại binh</button>
                    <button onclick="state.showPoolDrawer = false; renderLineupBuilder()" class="text-xs font-bold text-slate-400 hover:text-slate-700 px-1.5 cursor-pointer">✕</button>
                </div>
            </div>
            <div id="pool-drawer-list" class="flex items-center gap-1.5 flex-wrap max-h-24 overflow-y-auto">
                ${buildPoolDrawerChipsHtml(filteredPool, activeBoard)}
            </div>
        </div>
    ` : '';

    el.innerHTML = `
        <!-- Thanh Điều Khiển Gọn Trên 1 Dòng (Để 100% Bảng Chiến Thuật nằm trọn trong màn hình) -->
        <div class="bg-white rounded-xl border border-slate-200/90 shadow-2xs px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <!-- Cụm Trái: Chọn Bảng + Gắn/Đổi Phiên + Sửa/Sao chép/Mới/Xóa + Gộp/Tách + Kho Quân Số -->
            <div class="flex flex-wrap items-center gap-1.5">
                <select onchange="changeLineupPreset(this.value)" class="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-extrabold text-slate-900 focus:outline-none focus:border-blue-600 max-w-[230px] truncate">
                    ${presetOptions}
                </select>
                ${sessions.length > 0 ? `
                    <select onchange="changeLineupSession(this.value)"
                            title="Gắn hoặc đổi phiên cho bảng này (Gắn phiên mở = lọc người ĐK + Dự bị · Không gắn phiên = hiển thị đầy đủ)"
                            class="rounded-lg border px-2 py-1 text-xs font-bold focus:outline-none focus:border-blue-600 max-w-[215px] truncate cursor-pointer ${isSessionLinked ? (isPoolSessionActive ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-300 bg-slate-100 text-slate-700') : 'border-slate-300 bg-white text-slate-600'}">
                        ${poolSessionOpts}
                    </select>
                ` : ''}
                <button onclick="openEditPresetModal()" title="Sửa tên bảng, gắn/đổi phiên, lọc theo phiên và chỉnh ngày hiển thị" class="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold transition cursor-pointer">
                    ✏️ Sửa
                </button>
                <button onclick="openCreatePresetModal(true)" title="Sao chép bảng tuần trước, tự lọc người vắng và tự cập nhật ngày theo phiên" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer">
                    Sao chép
                </button>
                <button onclick="openCreatePresetModal(false)" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer">
                    + Mới
                </button>
                <button onclick="openManagePresetsModal()"
                        title="Xóa hoặc quản lý các bảng đội hình"
                        class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-xs font-semibold transition cursor-pointer">
                    🗑️ Xóa
                </button>

                <div class="h-4 w-[1px] bg-slate-200 mx-0.5"></div>

                <!-- Menu Bố Cục Gộp / Tách Nhóm 1-Click -->
                <div class="inline-flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200/80 text-[11px] font-bold">
                    <span class="px-2 text-slate-400">Bố cục nhóm:</span>
                    <button onclick="applyGroupLayoutPreset('1-1-3')" title="Trụ 1 rời · Trụ 2 rời · Gộp 3 Team DEF" class="px-2 py-0.5 rounded-md hover:bg-white hover:shadow-2xs text-slate-700 transition cursor-pointer">
                        Chuẩn 1-1-3
                    </button>
                    <button onclick="applyGroupLayoutPreset('2-3')" title="Gộp Cụm 2 Trụ · Gộp Cụm 3 DEF" class="px-2 py-0.5 rounded-md hover:bg-white hover:shadow-2xs text-slate-700 transition cursor-pointer">
                        Gộp 2-3
                    </button>
                    <button onclick="applyGroupLayoutPreset('1-1-1-1-1')" title="Tách rời cả 10 Tổ độc lập" class="px-2 py-0.5 rounded-md hover:bg-white hover:shadow-2xs text-slate-700 transition cursor-pointer">
                        Tách Rời 10 Tổ
                    </button>
                </div>

                <button onclick="state.showPoolDrawer = !state.showPoolDrawer; renderLineupBuilder()"
                        class="px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${state.showPoolDrawer ? 'bg-blue-600 text-white border-blue-600' : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'}">
                    Kho quân số (${unassignedCount}) ${state.showPoolDrawer ? '▲' : '▼'}
                </button>
            </div>

            <!-- Cụm Giữa: Chú giải 8 Hệ phái -->
            <div class="hidden 2xl:flex items-center gap-1">
                ${classPillsHtml}
            </div>

            <!-- Cụm Phải: Báo Off, Dự Bị, Port Chuyên Cần & Xuất Excel -->
            <div class="flex flex-wrap items-center gap-1.5">
                ${(() => {
                    const s = activeBoard.autoReserveSummary || {};
                    const isOpenSess = isSessionLinked && s.sessionStatus === 'open';
                    const warnCount = isSessionLinked ? (isOpenSess ? (s.removableOnBoardCount || 0) : (s.offOnBoardCount || 0)) : 0;
                    const warnTip = isOpenSess
                        ? `Có ${s.offOnBoardCount || 0} Báo Off + ${s.unregisteredOnBoardCount || 0} Không đăng ký đang nằm trên bảng đội hình này`
                        : `Có ${s.offOnBoardCount || 0} thành viên Báo Off đang nằm trên bảng đội hình này`;
                    return `
                        <button onclick="openReportOffModal()" title="Ghi nhận thành viên Báo Off &amp; rút người Báo Off + Không đăng ký ra khỏi bảng đội hình đang mở" class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition cursor-pointer inline-flex items-center gap-1">
                            <span>🚫 Báo Off${isSessionLinked ? ` (${s.offCount || 0})` : ''}</span>
                            ${warnCount > 0 ? `<span class="px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-extrabold leading-tight" title="${escapeHtml(warnTip)}">${warnCount} cần rút</span>` : ''}
                        </button>
                    `;
                })()}
                <button onclick="openAutoReserveModal()" title="Tự động tính Dự bị: ai không nằm trong 60 slot chính và không Báo Off" class="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-xs font-bold transition cursor-pointer">
                    🔄 Dự Bị (${activeBoard.autoReserveSummary?.reserveCount || 0})
                </button>
                <button onclick="openPortAttendanceModal()" title="Port toàn bộ 60 người chính + Dự bị sang Bảng Báo Cáo Chuyên Cần (tự loại trừ Đương Gia)" class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition cursor-pointer">
                    📊 Port Chuyên Cần
                </button>
                <a href="/api/lineup/${activeBoard.presetId}/export-tactical.xlsx" class="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition">
                    Excel
                </a>
            </div>
        </div>

        <!-- Bảng Chiến Thuật 60vs60 Chính (Hiển thị trọn vẹn trong 1 màn hình) -->
        <div id="lineup-root" class="space-y-2.5">
            ${poolDrawerHtml}

            <!-- Hàng 1: Teams 1 -> 5 (Hỗ trợ Gộp / Tách linh hoạt) -->
            ${renderFiveTeamRowWithDynamicGroups(activeBoard.mainTeams.slice(0, 5), 1)}

            <!-- Hàng 2: Teams 6 -> 10 (Hỗ trợ Gộp / Tách linh hoạt) -->
            ${renderFiveTeamRowWithDynamicGroups(activeBoard.mainTeams.slice(5, 10), 2)}

            <!-- Khung Footer Thông Báo Nhắc Nhở Chi Tiết & Thanh Lead Động Theo Đoàn -->
            <div class="bg-white rounded-xl border border-slate-300 shadow-2xs p-3 space-y-2.5">
                <!-- Hàng 1: Thông Báo Nhắc Nhở Toàn Bang (hiển thị đầy đủ, hỗ trợ nhiều dòng) + Liên Hệ + Ngày/Phiên -->
                <div class="flex flex-col lg:flex-row items-stretch gap-2.5">
                    <div class="flex-1 bg-amber-50/60 border border-amber-200/90 border-l-4 border-l-amber-500 rounded-lg px-3 py-2 flex flex-col gap-1">
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-[10px] font-extrabold uppercase tracking-wider text-amber-800 flex items-center gap-1">
                                📢 Thông Báo Nhắc Nhở Toàn Bang
                            </span>
                            <span class="text-[10px] text-amber-700/70 hidden sm:inline">Hỗ trợ nhiều dòng (nhấn Enter xuống dòng · tự lưu khi bấm ra ngoài)</span>
                        </div>
                        <textarea rows="2"
                                  onchange="updateTacticalFooter({ notes: this.value })"
                                  placeholder="Nhập thông báo chi tiết: giờ tập trung, yêu cầu vào Voice, chuẩn bị buff/kỹ năng, lưu ý đánh trụ..."
                                  class="w-full bg-transparent hover:bg-white/60 focus:bg-white rounded-md px-1.5 py-1 text-xs sm:text-[13px] leading-snug font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-400 resize-y">${escapeHtml(activeBoard.notes)}</textarea>
                    </div>

                    <div class="flex flex-row lg:flex-col justify-between gap-2 lg:w-64 shrink-0">
                        <div class="flex-1 bg-emerald-50 border border-emerald-300 rounded-lg px-2.5 py-1.5 flex items-center gap-2">
                            <span class="text-[11px] font-extrabold text-emerald-800 shrink-0">💬 Liên hệ:</span>
                            <input type="text"
                                   value="${escapeHtml(activeBoard.contactNote)}"
                                   onchange="updateTacticalFooter({ contact_note: this.value })"
                                   title="Liên hệ chỉ huy"
                                   class="w-full min-w-0 bg-transparent text-xs font-extrabold text-emerald-950 focus:outline-none">
                        </div>
                        <div class="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-center gap-2">
                            <span class="text-[11px] font-bold text-slate-500 shrink-0">📅 Phiên:</span>
                            <input type="text"
                                   value="${escapeHtml(activeBoard.dateLabel)}"
                                   onchange="updateTacticalFooter({ date_label: this.value })"
                                   title="Ngày & Phiên"
                                   class="w-full min-w-0 bg-transparent text-xs font-bold text-slate-800 focus:outline-none">
                        </div>
                    </div>
                </div>

                <!-- Hàng 2: Thanh Lead Động Khớp 100% Các Đoàn Đang Có Trên Bảng (hiển thị đầy đủ Tên Đoàn + Tên Lead) -->
                <div class="pt-2 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div class="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-stretch gap-2 flex-1">
                        ${(activeBoard.dynamicGroups || []).map(g => {
        const pillCls = g.zoneColor === 'tru'
            ? 'bg-amber-50 border-amber-300/90 text-amber-950'
            : g.zoneColor === 'custom'
                ? 'bg-indigo-50 border-indigo-300/90 text-indigo-950'
                : 'bg-emerald-50 border-emerald-300/90 text-emerald-950';
        const labelCls = g.zoneColor === 'tru'
            ? 'text-amber-800'
            : g.zoneColor === 'custom'
                ? 'text-indigo-800'
                : 'text-emerald-800';
        return `
                                <div class="${pillCls} border rounded-lg px-2.5 py-1.5 flex flex-col justify-center gap-0.5 lg:flex-1 lg:min-w-[200px]">
                                    <span class="text-[10px] font-extrabold uppercase tracking-wide ${labelCls} leading-tight" title="${escapeHtml(g.zoneLabel)}">${escapeHtml(g.zoneLabel)}</span>
                                    <div class="flex items-center gap-1 text-xs">
                                        <span class="shrink-0 text-[11px]">👑</span>
                                        ${buildDynamicGroupLeadSelectHtml(g.teamIds, g.leadName)}
                                    </div>
                                </div>
                            `;
    }).join('')}
                    </div>

                    <div class="flex items-center gap-1.5 shrink-0">
                        <button onclick="openManageLeadsModal()" title="Quản lý danh sách Đương Gia / Lead"
                                class="w-full sm:w-auto px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold transition cursor-pointer">
                            👑 Quản Lý Lead
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    if (window.guildHubLineup) {
        window.guildHubLineup.initDragSupport('lineup-root', {
            invokeMethodAsync: async function (methodName, ...args) {
                const presetId = state.data.activeBoard.presetId;
                if (methodName === 'OnJsDropOnSlotAsync') {
                    const [payloadJson, targetTeamId, targetSlotIndex] = args;
                    const payload = JSON.parse(payloadJson);
                    const res = await apiFetch(`/api/lineup/${presetId}/drop-slot`, {
                        method: 'POST',
                        body: JSON.stringify({ payload, targetTeamId, targetSlotIndex })
                    });
                    state.data.activeBoard = res.board;
                    updateTopHeaderInfo();
                    renderLineupBuilder();
                } else if (methodName === 'OnJsDropOnPoolAsync') {
                    const [sourceTeamId, sourceSlotIndex] = args;
                    const res = await apiFetch(`/api/lineup/${presetId}/drop-pool`, {
                        method: 'POST',
                        body: JSON.stringify({ sourceTeamId, sourceSlotIndex })
                    });
                    state.data.activeBoard = res.board;
                    updateTopHeaderInfo();
                    renderLineupBuilder();
                }
            }
        });
    }
}

// ======================== GỘP NHÓM (MERGE) & TÁCH NHÓM (SPLIT) HANDLERS ========================

function toggleCollapseGroup(groupKey) {
    state.collapsedGroups[groupKey] = !state.collapsedGroups[groupKey];
    renderLineupBuilder();
}

async function mergeAdjacentGroups(teamIds, labelA, labelB, zoneColor) {
    const defaultLabel = labelA === labelB ? labelA : `${labelA} + ${labelB}`;
    const chosenLabel = prompt(`Nhập tên chung cho Nhóm sau khi gộp (${teamIds.length} tổ):`, defaultLabel);
    if (chosenLabel === null) return;

    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/group-layout`, {
        method: 'POST',
        body: JSON.stringify({
            action: 'merge',
            teamIds,
            zoneLabel: chosenLabel.trim() || defaultLabel,
            zoneColor: zoneColor || 'def'
        })
    });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
    showToast(`🔗 Đã gộp thành nhóm "${chosenLabel.trim() || defaultLabel}"!`);
}

async function splitGroupTeams(teamIds) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/group-layout`, {
        method: 'POST',
        body: JSON.stringify({
            action: 'split',
            teamIds
        })
    });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
    showToast('✂️ Đã tách các tổ thành nhóm độc lập!');
}

async function splitSingleTeamFromGroup(teamId) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/group-layout`, {
        method: 'POST',
        body: JSON.stringify({
            action: 'split',
            teamIds: [teamId]
        })
    });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
    showToast('✂️ Đã tách tổ ra khỏi nhóm gộp!');
}

async function applyGroupLayoutPreset(layoutPreset) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/group-layout`, {
        method: 'POST',
        body: JSON.stringify({
            action: 'preset',
            layoutPreset
        })
    });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
    showToast(`Đã áp dụng bố cục nhóm (${layoutPreset})!`);
}

async function renameGroupZonePrompt(teamIds, currentLabel, currentColor) {
    const newLabel = prompt('Nhập tên mới cho Nhóm này:', currentLabel);
    if (newLabel === null || !newLabel.trim()) return;
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/group-layout`, {
        method: 'POST',
        body: JSON.stringify({
            action: 'merge',
            teamIds,
            zoneLabel: newLabel.trim(),
            zoneColor: currentColor
        })
    });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
}

// ======================== LINEUP ACTIONS ========================

async function updateSlotRoleTask(teamId, slotIndex, roleTask) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/slot-task`, {
        method: 'PUT',
        body: JSON.stringify({ teamId, slotIndex, roleTask })
    });
    state.data.activeBoard = res.board;
}

async function updateTacticalFooter(fields) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/meta`, {
        method: 'PUT',
        body: JSON.stringify(fields)
    });
    state.data.activeBoard = res.board;
    showToast('Đã lưu cập nhật!');
}

// ---- 1. Hàm Select Tên Lead ĐỘNG theo từng Đoàn (Đương Gia — không cần nhập thủ công) ----
async function updateGroupLead(teamIds, leadName) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/group-layout`, {
        method: 'POST',
        body: JSON.stringify({
            action: 'set_lead',
            teamIds,
            leadName
        })
    });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
    showToast(leadName ? `👑 Đã chọn Lead: ${leadName}` : 'Đã bỏ chọn Lead đoàn.');
}

function buildDynamicGroupLeadSelectHtml(teamIds, currentValue) {
    const cur = String(currentValue || '').trim();
    const leads = state.data?.guildLeads || state.data?.activeBoard?.guildLeads || [
        'Hana', 'Yang', 'Edric', 'Emih', 'Dung Công Chúa', 'Bé Bão', 'Bé Băng', 'Khánh'
    ];
    const leadLowerSet = new Set(leads.map(l => l.toLowerCase()));
    const extraMembers = (state.data?.members || [])
        .filter(m => m.is_active)
        .map(m => (m.ingame_name || m.ign || '').trim())
        .filter(name => name && !leadLowerSet.has(name.toLowerCase()));

    const allKnownLower = new Set([...leadLowerSet, ...extraMembers.map(n => n.toLowerCase())]);
    const legacyOpt = cur && !allKnownLower.has(cur.toLowerCase())
        ? `<option value="${escapeHtml(cur)}" selected>${escapeHtml(cur)}</option>`
        : '';

    const leadOpts = leads.map(name =>
        `<option value="${escapeHtml(name)}" ${name.toLowerCase() === cur.toLowerCase() ? 'selected' : ''}>${escapeHtml(name)}</option>`
    ).join('');

    const memberOpts = extraMembers.length > 0
        ? `<optgroup label="👥 Thành viên khác">${extraMembers.map(name =>
            `<option value="${escapeHtml(name)}" ${name.toLowerCase() === cur.toLowerCase() ? 'selected' : ''}>${escapeHtml(name)}</option>`
        ).join('')}</optgroup>`
        : '';

    const idsJson = JSON.stringify(teamIds || []);
    return `
        <select onchange='updateGroupLead(${idsJson}, this.value)'
                class="w-full min-w-0 bg-transparent font-extrabold text-slate-900 focus:outline-none cursor-pointer truncate">
            <option value="">-- Chọn --</option>
            ${legacyOpt}
            <optgroup label="👑 Đương Gia Bang Hội">
                ${leadOpts}
            </optgroup>
            ${memberOpts}
        </select>
    `;
}

function openManageLeadsModal() {
    const leads = state.data?.guildLeads || [];
    openModal(`
        <form onsubmit="submitManageLeads(event)" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">👑 Danh Sách Đương Gia / Lead</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Hiển thị trong Dropdown chọn Lead và tự động loại trừ khỏi Bảng Chuyên Cần</p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Danh sách Đương Gia (mỗi dòng 1 tên hoặc cách nhau dấu phẩy)</label>
                <textarea id="leads-textarea" rows="6" required
                          class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-bold text-slate-900 focus:outline-none focus:border-amber-500">${escapeHtml(leads.join('\n'))}</textarea>
            </div>
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold cursor-pointer">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold cursor-pointer">Lưu Danh Sách Đương Gia</button>
            </div>
        </form>
    `, 'max-w-md');
}

async function submitManageLeads(e) {
    e.preventDefault();
    const raw = document.getElementById('leads-textarea')?.value || '';
    const leads = raw.split(/[\n,;]+/).map(x => x.trim()).filter(Boolean);
    const res = await apiFetch('/api/settings/leads', {
        method: 'POST',
        body: JSON.stringify({ leads })
    });
    state.data.guildLeads = res.guildLeads;
    if (state.data.activeBoard) state.data.activeBoard.guildLeads = res.guildLeads;
    closeModal();
    await loadBootstrap(true);
    showToast(res.message || 'Đã cập nhật danh sách Đương Gia!');
}

// ---- 2. Hàm Báo Off ----
async function openReportOffModal(overrideSessionId = null, preloadedSummary = null) {
    const b = state.data?.activeBoard;
    if (!b) return;
    if (preloadedSummary) {
        renderReportOffModal(preloadedSummary);
        return;
    }

    const sessions = state.data.sessions || [];
    const fallbackOpenSessId = sessions.find(s => s.status === 'open')?.id || sessions[0]?.id || null;
    const targetSessionId = overrideSessionId || b.sessionId || b.autoReserveSummary?.sessionId || fallbackOpenSessId;
    try {
        const qs = targetSessionId ? `?session_id=${encodeURIComponent(targetSessionId)}` : '';
        const res = await apiFetch(`/api/lineup/${b.presetId}/off-summary${qs}`);
        if (res.summary) {
            if (!overrideSessionId && b.sessionId && Number(res.summary.sessionId) === Number(b.sessionId)) {
                b.autoReserveSummary = res.summary;
                renderLineupBuilder();
            }
            renderReportOffModal(res.summary);
            return;
        }
    } catch (_) { }

    renderReportOffModal(b.autoReserveSummary || {
        sessionId: targetSessionId,
        offMembers: [],
        unregisteredOnBoardMembers: [],
        offCount: 0,
        offInMainCount: 0,
        offOnBoardCount: 0,
        unregisteredOnBoardCount: 0,
        removableOnBoardCount: 0
    });
}

function renderReportOffModal(summary) {
    const b = state.data.activeBoard;
    const safeSummary = summary || b?.autoReserveSummary || { sessionId: b?.sessionId, offMembers: [], unregisteredOnBoardMembers: [] };
    const offMembers = safeSummary.offMembers || [];
    const unregisteredOnBoard = safeSummary.unregisteredOnBoardMembers || [];
    const selectedSessionId = safeSummary.sessionId || b?.sessionId || null;
    const offOnBoardCount = safeSummary.offOnBoardCount ?? offMembers.filter(x => x.isOnBoard).length;
    const unregisteredOnBoardCount = safeSummary.unregisteredOnBoardCount ?? unregisteredOnBoard.length;
    const removableOnBoardCount = safeSummary.removableOnBoardCount ?? (offOnBoardCount + unregisteredOnBoardCount);
    state.reportOffSessionId = selectedSessionId;

    const offIds = new Set(offMembers.map(x => x.memberId));
    const sessions = state.data.sessions || [];
    const activeMembers = (state.data.members || []).filter(m => m.is_active);
    const availableToOff = activeMembers.filter(m => !offIds.has(m.id));

    const sessOpts = sessions.length > 0
        ? sessions.map(s => `<option value="${s.id}" ${s.id === selectedSessionId ? 'selected' : ''}>[${escapeHtml(s.event_type)}] ${escapeHtml(s.title)} (${escapeHtml(s.start_time.slice(0, 10))})</option>`).join('')
        : `<option value="">-- Chưa có phiên (hãy tạo phiên trước) --</option>`;

    const memOpts = availableToOff.map(m =>
        `<option value="${m.id}">${escapeHtml(m.ingame_name || m.ign)} — ${escapeHtml(m.class_name)}</option>`
    ).join('');

    const unregisteredListHtml = unregisteredOnBoard.length > 0
        ? `
            <div class="bg-amber-50/70 border border-amber-300 rounded-xl p-2.5 space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-extrabold text-amber-900">⚠️ Đang trên bảng nhưng CHƯA ĐĂNG KÝ (${unregisteredOnBoard.length} người):</span>
                </div>
                <div class="max-h-36 overflow-y-auto space-y-1.5">
                    ${unregisteredOnBoard.map(u => `
                        <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 text-xs">
                            <div class="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                                <div class="flex items-center gap-2 min-w-0">
                                    <img src="${escapeHtml(u.classIconUrl)}" class="w-4 h-4 object-contain shrink-0">
                                    <span class="font-extrabold text-slate-900 truncate">${escapeHtml(u.ingameName || u.ign)}</span>
                                    <span class="text-[10px] font-bold text-amber-700">Chưa đăng ký</span>
                                </div>
                                ${u.boardLocation ? `
                                    <span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 border border-amber-300 text-[10px] font-extrabold shrink-0">
                                        Đang ở: ${escapeHtml(u.boardLocation)}
                                    </span>
                                ` : ''}
                            </div>
                            <button type="button" onclick="removeSingleOffMemberFromBoard(${u.memberId}, ${selectedSessionId || 'null'})"
                                    title="Rút thành viên chưa đăng ký này khỏi bảng đội hình đang mở"
                                    class="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold shrink-0 cursor-pointer">
                                Rút khỏi bảng
                            </button>
                        </div>
                    `).join('')}
                </div>
            </div>
        `
        : '';

    const offListHtml = offMembers.length > 0
        ? offMembers.map(o => `
            <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs ${o.isOnBoard ? 'bg-amber-50/90 border-amber-300' : 'bg-rose-50 border-rose-200'}">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <div class="flex items-center gap-2 min-w-0">
                        <img src="${escapeHtml(o.classIconUrl)}" class="w-4 h-4 object-contain shrink-0">
                        <span class="font-extrabold ${o.isOnBoard ? 'text-amber-950' : 'text-rose-900'} truncate">${escapeHtml(o.ingameName || o.ign)}</span>
                        <span class="${o.isOnBoard ? 'text-amber-800/80' : 'text-rose-600/80'} text-[11px] truncate">${o.offReason ? `(${escapeHtml(o.offReason)})` : '(Không ghi lý do)'}</span>
                    </div>
                    ${o.isOnBoard && o.boardLocation ? `
                        <span class="px-1.5 py-0.5 rounded bg-amber-200/80 text-amber-950 border border-amber-300 text-[10px] font-extrabold shrink-0">
                            Đang ở: ${escapeHtml(o.boardLocation)}
                        </span>
                    ` : ''}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    ${o.isOnBoard ? `
                        <button type="button" onclick="removeSingleOffMemberFromBoard(${o.memberId}, ${selectedSessionId || 'null'})"
                                title="Rút riêng thành viên này khỏi bảng đội hình đang mở (vẫn giữ trạng thái Báo Off)"
                                class="px-2 py-0.5 rounded bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold cursor-pointer">
                            Rút khỏi bảng
                        </button>
                    ` : ''}
                    <button type="button" onclick="cancelMemberOff(${o.memberId}, ${selectedSessionId || 'null'})"
                            class="px-2 py-0.5 rounded bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-300 text-[11px] font-bold cursor-pointer">
                        Hủy Off
                    </button>
                </div>
            </div>
        `).join('')
        : `<div class="text-xs text-slate-400 text-center py-3 bg-slate-50 rounded-lg border border-dashed border-slate-200">Chưa có thành viên nào Báo Off trong phiên này.</div>`;

    const warnBreakdownText = (offOnBoardCount > 0 && unregisteredOnBoardCount > 0)
        ? `${offOnBoardCount} Off + ${unregisteredOnBoardCount} Không ĐK trên bảng`
        : (unregisteredOnBoardCount > 0
            ? `${unregisteredOnBoardCount} Không ĐK trên bảng`
            : `${offOnBoardCount} Off trên bảng`);

    const bulkRemoveBtnHtml = removableOnBoardCount > 0
        ? `
            <button id="btn-remove-all-off-board" type="button" onclick="removeAllOffMembersFromBoard(${selectedSessionId || 'null'})"
                    title="Rút toàn bộ ${offOnBoardCount} người Báo Off + ${unregisteredOnBoardCount} người Không đăng ký đang có tên ra khỏi bảng đội hình đang mở"
                    class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold shadow-xs transition cursor-pointer shrink-0">
                🧹 Rút ${removableOnBoardCount} người (Off + Không ĐK) khỏi bảng
            </button>
        `
        : ((offMembers.length > 0 || selectedSessionId) ? `
            <span class="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold shrink-0">
                ✓ Đã rút sạch Off &amp; Không ĐK
            </span>
        ` : '');

    openModal(`
        <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div class="min-w-0 pr-2">
                    <h3 class="text-base font-extrabold text-slate-900">🚫 Hàm Báo Off &amp; Rút Người Không Đăng Ký</h3>
                    <p class="text-xs text-slate-500 mt-0.5">
                        Đội hình đang mở: <strong class="text-slate-800">${escapeHtml(b.presetName)}</strong> (${b.mainFilled}/60) · Rút sạch người <strong>Báo Off + Không đăng ký</strong> khỏi bảng
                    </p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <form onsubmit="submitReportOff(event)" class="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Phiên áp dụng</label>
                    <select id="off-session-id" onchange="onReportOffSessionChange(this.value)" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">${sessOpts}</select>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Chọn thành viên Báo Off *</label>
                        <select id="off-member-id" required class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">
                            ${memOpts || '<option value="">Tất cả đã báo Off</option>'}
                        </select>
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Lý do Báo Off</label>
                        <input id="off-reason" type="text" placeholder="VD: Bận việc, đi làm, học bài..." class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium">
                    </div>
                </div>
                <div class="flex flex-wrap gap-1.5">
                    ${['Bận việc cá nhân', 'Đi làm / tăng ca', 'Bận học', 'Mất mạng / điện', 'Xin phép Đương Gia'].map(r =>
        `<button type="button" onclick="document.getElementById('off-reason').value='${r}'" class="px-2 py-0.5 rounded bg-white hover:bg-rose-50 border border-slate-300 text-[11px] font-semibold text-slate-600 cursor-pointer">${r}</button>`
    ).join('')}
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label class="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer">
                        <input id="off-remove-slot" type="checkbox" checked class="rounded text-rose-600">
                        <span>Tự động rút khỏi 60 slot chính (nếu đang xếp)</span>
                    </label>
                    <button type="submit" class="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer">
                        🚫 Xác Nhận Báo Off
                    </button>
                </div>
            </form>

            <div class="space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <span class="text-xs font-extrabold text-slate-700">Lọc trên bảng &amp; Báo Off (${offMembers.length} Off):</span>
                        ${removableOnBoardCount > 0 ? `<span class="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[11px] font-extrabold">⚠ ${warnBreakdownText}</span>` : ''}
                    </div>
                    ${bulkRemoveBtnHtml}
                </div>
                ${unregisteredListHtml}
                <div class="space-y-1.5">
                    <div class="text-[11px] font-extrabold text-slate-600">Danh sách đang Báo Off (${offMembers.length} người):</div>
                    <div class="max-h-52 overflow-y-auto space-y-1.5">${offListHtml}</div>
                </div>
            </div>
        </div>
    `, 'max-w-xl');
}

async function onReportOffSessionChange(sessionVal) {
    const sessionId = Number(sessionVal) || null;
    await openReportOffModal(sessionId);
}

async function removeAllOffMembersFromBoard(sessionId) {
    const b = state.data.activeBoard;
    const effectiveSessionId = Number(sessionId) || Number(document.getElementById('off-session-id')?.value) || null;
    const btn = document.getElementById('btn-remove-all-off-board');
    const prevText = btn ? btn.textContent : '';
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang rút khỏi bảng...';
    }
    try {
        const res = await apiFetch(`/api/lineup/${b.presetId}/remove-off-members`, {
            method: 'POST',
            body: JSON.stringify({ session_id: effectiveSessionId, include_sub: true, include_unregistered: true })
        });
        if (res.board) state.data.activeBoard = res.board;
        updateTopHeaderInfo();
        renderLineupBuilder();
        renderReportOffModal(res.summary || state.data.activeBoard?.autoReserveSummary);
        showToast(res.message || 'Đã rút toàn bộ người Báo Off + Không đăng ký khỏi bảng!');
    } catch (err) {
        if (btn) {
            btn.disabled = false;
            btn.textContent = prevText;
        }
        showToast(err.message, 'error');
    }
}

async function removeSingleOffMemberFromBoard(memberId, sessionId) {
    const b = state.data.activeBoard;
    const effectiveSessionId = Number(sessionId) || Number(document.getElementById('off-session-id')?.value) || null;
    try {
        const res = await apiFetch(`/api/lineup/${b.presetId}/remove-off-members`, {
            method: 'POST',
            body: JSON.stringify({ session_id: effectiveSessionId, member_id: memberId, include_sub: true, include_unregistered: true })
        });
        if (res.board) state.data.activeBoard = res.board;
        updateTopHeaderInfo();
        renderLineupBuilder();
        renderReportOffModal(res.summary || state.data.activeBoard?.autoReserveSummary);
        showToast(res.message || 'Đã rút thành viên khỏi bảng đội hình!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function submitReportOff(e) {
    e.preventDefault();
    const b = state.data.activeBoard;
    const session_id = Number(document.getElementById('off-session-id')?.value) || null;
    const member_id = Number(document.getElementById('off-member-id')?.value);
    const reason = document.getElementById('off-reason')?.value?.trim() || '';
    const remove_from_lineup = document.getElementById('off-remove-slot')?.checked ?? true;
    if (!member_id) return;

    try {
        const res = await apiFetch('/api/attendance/report-off', {
            method: 'POST',
            body: JSON.stringify({ session_id, member_id, preset_id: b.presetId, reason, remove_from_lineup })
        });
        if (res.board) state.data.activeBoard = res.board;
        await loadBootstrap(true);
        openReportOffModal(session_id, res.summary || null);
        showToast(res.message || 'Đã ghi nhận Báo Off!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function cancelMemberOff(memberId, sessionId) {
    const b = state.data.activeBoard;
    try {
        const res = await apiFetch('/api/attendance/cancel-off', {
            method: 'POST',
            body: JSON.stringify({ session_id: sessionId, member_id: memberId, preset_id: b.presetId })
        });
        if (res.board) state.data.activeBoard = res.board;
        await loadBootstrap(true);
        openReportOffModal(sessionId, res.summary || null);
        showToast(res.message || 'Đã hủy Báo Off!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ---- 3. Hàm Dự Bị Tự Động (ai không có tên trong 60 slot chính & không Báo Off => Dự bị) ----
function openAutoReserveModal() {
    const b = state.data.activeBoard;
    const summary = b?.autoReserveSummary || { mainCount: b.mainFilled, reserveCount: 0, offCount: 0, reserves: [], offMembers: [] };
    const reserves = summary.reserves || [];

    const reserveChipsHtml = reserves.length > 0
        ? reserves.map((m, idx) => {
            const pal = getClassPalette(m.classCode);
            return `
                <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs"
                     style="background:${pal.bg}; border-color:${pal.border}; color:${pal.text}">
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="font-mono text-[10px] opacity-70">#${idx + 1}</span>
                        <span class="w-4 h-4 rounded flex items-center justify-center shrink-0" style="background:${pal.iconBg}">
                            <img src="${escapeHtml(m.classIconUrl)}" class="w-3 h-3 object-contain">
                        </span>
                        <span class="font-extrabold truncate">${escapeHtml(m.ingameName || m.ign)}</span>
                        ${m.isLead ? '<span class="text-[9px] px-1 py-0.2 rounded bg-amber-200 text-amber-900 font-bold">👑 ĐG</span>' : ''}
                    </div>
                    <span class="text-[10px] font-bold opacity-80 shrink-0">${escapeHtml(m.className)}</span>
                </div>
            `;
        }).join('')
        : `<div class="col-span-full text-center text-xs text-slate-400 py-5">Không có thành viên dự bị nào (tất cả thành viên đang nằm trong 60 slot chính hoặc đã Báo Off).</div>`;

    openModal(`
        <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">🔄 Danh Sách Dự Bị Tự Động</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Quy tắc: <strong>Ai không nằm trong 60 slot chính &amp; không Báo Off = Dự bị</strong></p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <div class="grid grid-cols-3 gap-2.5 text-center">
                <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5">
                    <div class="text-[11px] font-bold text-emerald-700">60 Slot Chính</div>
                    <div class="text-xl font-extrabold text-emerald-800">${summary.mainCount}/60</div>
                </div>
                <div class="rounded-xl bg-sky-50 border border-sky-200 p-2.5">
                    <div class="text-[11px] font-bold text-sky-700">Dự Bị Tự Tính</div>
                    <div class="text-xl font-extrabold text-sky-800">${reserves.length}</div>
                </div>
                <div class="rounded-xl bg-rose-50 border border-rose-200 p-2.5">
                    <div class="text-[11px] font-bold text-rose-700">Đã Báo Off</div>
                    <div class="text-xl font-extrabold text-rose-800">${summary.offCount}</div>
                </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-72 overflow-y-auto p-1">
                ${reserveChipsHtml}
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button type="button" onclick="openReportOffModal()" class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer">
                    🚫 Bổ Sung Báo Off
                </button>
                <div class="flex gap-2">
                    <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold cursor-pointer">Đóng</button>
                    <button type="button" onclick="openPortAttendanceModal()" class="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer">
                        📊 Port 60 Chính + Dự Bị Qua Chuyên Cần
                    </button>
                </div>
            </div>
        </div>
    `, 'max-w-3xl');
}

async function syncAutoReservesNow() {
    const b = state.data.activeBoard;
    try {
        const res = await apiFetch(`/api/lineup/${b.presetId}/sync-reserves`, {
            method: 'POST',
            body: JSON.stringify({ session_id: b.autoReserveSummary?.sessionId || b.sessionId })
        });
        state.data.activeBoard = res.board;
        state.showSubTeams = true;
        closeModal();
        renderLineupBuilder();
        showToast(res.message || 'Đã tự động xếp Dự bị!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ---- 4. Hàm Port hết 60 người chính + Dự bị sang Bảng Chuyên Cần (LOẠI TRỪ ĐƯƠNG GIA) ----
function openPortAttendanceModal() {
    const b = state.data.activeBoard;
    const summary = b?.autoReserveSummary || { sessionId: b?.sessionId, mainCount: b.mainFilled, reserveCount: 0, offCount: 0, mainPortCount: b.mainFilled, reservePortCount: 0, skippedLeadCount: 0 };
    const sessions = state.data.sessions || [];
    const nowStr = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const hasSessions = sessions.length > 0;
    const isScrimGuess = /scrim/i.test(`${b.presetName || ''} ${b.dateLabel || ''}`);

    const sessOpts = sessions.map(s =>
        `<option value="${s.id}" ${s.id === summary.sessionId ? 'selected' : ''}>[${escapeHtml(s.event_type)}] ${escapeHtml(s.title)} (${escapeHtml(s.start_time.slice(0, 10))})</option>`
    ).join('');

    openModal(`
        <form onsubmit="submitPortAttendance(event)" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">📊 Port 60 Chính + Dự Bị Qua Bảng Chuyên Cần</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Tự động bỏ qua <strong>Đương Gia</strong> vì không tính chuyên cần cho Đương Gia</p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                    <div class="text-[11px] font-bold text-emerald-700">✅ Chính Thức Port</div>
                    <div class="text-2xl font-extrabold text-emerald-800">${summary.mainPortCount ?? summary.mainCount}</div>
                    <div class="text-[10px] text-emerald-600">Ghi nhận: Tham gia</div>
                </div>
                <div class="rounded-xl bg-sky-50 border border-sky-200 p-3">
                    <div class="text-[11px] font-bold text-sky-700">🔄 Dự Bị Port</div>
                    <div class="text-2xl font-extrabold text-sky-800">${summary.reservePortCount ?? summary.reserveCount}</div>
                    <div class="text-[10px] text-sky-600">Ghi nhận: Dự bị</div>
                </div>
                <div class="rounded-xl bg-amber-50 border border-amber-200 p-3">
                    <div class="text-[11px] font-bold text-amber-800">👑 Đương Gia (Bỏ qua)</div>
                    <div class="text-2xl font-extrabold text-amber-800">${summary.skippedLeadCount || 0}</div>
                    <div class="text-[10px] text-amber-700">Không tính chuyên cần</div>
                </div>
                <div class="rounded-xl bg-rose-50 border border-rose-200 p-3">
                    <div class="text-[11px] font-bold text-rose-700">🚫 Báo Off</div>
                    <div class="text-2xl font-extrabold text-rose-800">${summary.offCount}</div>
                    <div class="text-[10px] text-rose-600">Giữ nguyên: Vắng</div>
                </div>
            </div>

            <div class="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                <div class="flex items-center gap-4 text-xs font-bold text-slate-700">
                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="radio" name="port-mode" value="existing" ${hasSessions ? 'checked' : ''} onchange="togglePortSessionMode()">
                        <span>Port vào phiên có sẵn</span>
                    </label>
                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input type="radio" name="port-mode" value="new" ${!hasSessions ? 'checked' : ''} onchange="togglePortSessionMode()">
                        <span>+ Tạo phiên mới và Port luôn</span>
                    </label>
                </div>

                <div id="port-existing-box" class="${hasSessions ? '' : 'hidden'}">
                    <label class="block text-xs font-bold text-slate-700 mb-1">Chọn phiên Scrim / Bang Chiến đích</label>
                    <select id="port-session-id" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">${sessOpts}</select>
                </div>

                <div id="port-new-box" class="${!hasSessions ? '' : 'hidden'} space-y-2.5">
                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div class="sm:col-span-2">
                            <label class="block text-xs font-bold text-slate-700 mb-1">Tên phiên mới</label>
                            <input id="port-new-title" type="text" value="${escapeHtml(b.dateLabel || b.presetName || 'Bang Chiến 60vs60')}" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">Loại trận</label>
                            <select id="port-new-type" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold">
                                <option value="Bang Chiến" ${!isScrimGuess ? 'selected' : ''}>Bang Chiến</option>
                                <option value="Scrim" ${isScrimGuess ? 'selected' : ''}>Scrim</option>
                            </select>
                        </div>
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Ngày &amp; Giờ trận đấu (dùng để tính vào Báo cáo Tháng)</label>
                        <input id="port-new-start" type="datetime-local" value="${nowStr}" class="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
                    </div>
                </div>

                <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer pt-1">
                    <input id="port-include-reserves" type="checkbox" checked class="rounded text-indigo-600">
                    <span>Port luôn toàn bộ <strong>${summary.reservePortCount ?? summary.reserveCount} người Dự bị</strong> (ngoài 60 slot chính, không Báo Off, trừ Đương Gia)</span>
                </label>
            </div>

            <div class="flex justify-end gap-2 pt-1">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold cursor-pointer">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm cursor-pointer">
                    🚀 Port Sang Bảng Chuyên Cần Ngay
                </button>
            </div>
        </form>
    `, 'max-w-xl');
}

function togglePortSessionMode() {
    const mode = document.querySelector('input[name="port-mode"]:checked')?.value || 'existing';
    document.getElementById('port-existing-box')?.classList.toggle('hidden', mode !== 'existing');
    document.getElementById('port-new-box')?.classList.toggle('hidden', mode !== 'new');
}

async function submitPortAttendance(e) {
    e.preventDefault();
    const b = state.data.activeBoard;
    const mode = document.querySelector('input[name="port-mode"]:checked')?.value || 'existing';
    const include_reserves = document.getElementById('port-include-reserves')?.checked ?? true;

    const payload = { include_reserves };
    if (mode === 'new') {
        payload.create_new_session = true;
        payload.title = document.getElementById('port-new-title')?.value?.trim() || '';
        payload.event_type = document.getElementById('port-new-type')?.value || 'Bang Chiến';
        payload.start_time = document.getElementById('port-new-start')?.value || '';
    } else {
        payload.session_id = Number(document.getElementById('port-session-id')?.value) || null;
    }

    try {
        const res = await apiFetch(`/api/lineup/${b.presetId}/port-attendance`, {
            method: 'POST',
            body: JSON.stringify(payload)
        });
        closeModal();
        if (res.month) state.reportMonth = res.month;
        await loadBootstrap(true);
        showToast(res.message);
        switchTab('analytics');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// ---- 5. Hàm Gắn Biến Tên Ingame trực tiếp vào ID Discord ----
function openBindIngameModal(memberId) {
    const members = state.data.members || [];
    const m = memberId ? members.find(x => x.id === memberId) : null;
    const realDiscordId = m && m.discord_id && !String(m.discord_id).startsWith('1000000000000000') ? m.discord_id : '';

    openModal(`
        <form onsubmit="submitBindIngame(event, ${memberId || 'null'})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">🔗 Gắn Tên Ingame ↔ ID Discord</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Liên kết cố định Tên Ingame vào ID Discord để điểm danh &amp; tag chính xác</p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Tên Ingame (Biến ingame_name) *</label>
                <input id="bind-ingame-name" type="text" required value="${escapeHtml(m?.ingame_name || m?.ign || '')}" placeholder="VD: Yang, Hana, Umine..." class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-extrabold">
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Discord User ID *</label>
                <input id="bind-discord-id" type="text" required value="${escapeHtml(realDiscordId)}" placeholder="VD: 123456789012345678 (Bật Developer Mode → Copy User ID)" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono">
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Discord Username (tùy chọn)</label>
                <input id="bind-discord-user" type="text" value="${escapeHtml(m?.discord_username || '')}" placeholder="VD: yang_lht" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
            </div>
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold cursor-pointer">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer">🔗 Lưu Liên Kết</button>
            </div>
        </form>
    `, 'max-w-md');
}

async function submitBindIngame(e, memberId) {
    e.preventDefault();
    try {
        const res = await apiFetch('/api/members/bind-ingame', {
            method: 'POST',
            body: JSON.stringify({
                member_id: memberId || undefined,
                ingame_name: document.getElementById('bind-ingame-name')?.value?.trim() || '',
                discord_id: document.getElementById('bind-discord-id')?.value?.trim() || '',
                discord_username: document.getElementById('bind-discord-user')?.value?.trim() || ''
            })
        });
        closeModal();
        await loadBootstrap(true);
        showToast(res.message || 'Đã gắn Tên Ingame vào ID Discord!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function autoFillAllCombos() {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/auto-combo`, { method: 'POST' });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
    showToast('Đã tự động điền Combo Kỹ năng chuẩn!');
}

function openQuickPickMemberModal(teamId, slotIndex) {
    const b = state.data.activeBoard;
    const team = [...b.mainTeams, ...b.subTeams].find(t => t.teamId === teamId);
    const slot = team?.slots.find(s => s.slotIndex === slotIndex);
    if (!team || !slot) return;

    const isPoolSessionActive = Boolean(b.isPoolSessionActive);
    const unassigned = (b.pool || []).filter(m => !m.isAssigned && isEligibleForPoolDrawer(m, b));
    const unregisteredUnassigned = isPoolSessionActive
        ? (b.pool || []).filter(m => !m.isAssigned && !isEligibleForPoolDrawer(m, b) && m.attendance_status !== 'absent')
        : [];
    const assigned = (b.pool || []).filter(m => m.isAssigned);

    const renderMemberPickBtn = (m) => {
        const pal = getClassPalette(m.class_code);
        const statusTag = isPoolSessionActive && m.attendance_status === 'sub'
            ? `<span class="text-[9px] px-1 py-0.2 rounded bg-sky-600 text-white font-extrabold shrink-0">Dự bị</span>`
            : (isPoolSessionActive && m.attendance_status === 'late'
                ? `<span class="text-[9px] px-1 py-0.2 rounded bg-amber-500 text-white font-extrabold shrink-0">Trễ</span>`
                : '');
        return `
            <button onclick="assignMemberToExactSlot(${teamId}, ${slotIndex}, ${m.id})"
                    style="background:${pal.bg}; color:${pal.text}; border-color:${pal.border}"
                    class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs font-bold hover:brightness-95 transition cursor-pointer text-left">
                <div class="flex items-center gap-1.5 min-w-0">
                    <img src="${escapeHtml(m.class_icon_url)}" class="w-4 h-4 object-contain shrink-0">
                    <span class="truncate">${escapeHtml(m.ign)}</span>
                    ${statusTag}
                </div>
                <span class="text-[10px] opacity-75 shrink-0">${escapeHtml(m.class_name)}</span>
            </button>
        `;
    };

    openModal(`
        <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">
                        ${escapeHtml(team.zoneLabel)} · ${escapeHtml(team.teamName)} — Vị trí #${slotIndex + 1}
                    </h3>
                    <p class="text-xs text-slate-500">
                        ${slot.isOccupied ? `Đang xếp: <strong>${escapeHtml(slot.displayName)}</strong> (${escapeHtml(slot.className)})` : 'Chọn 1 thành viên bên dưới để điều động vào vị trí này'}
                    </p>
                </div>
                <button onclick="closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>

            ${slot.isOccupied ? `
                <div class="flex flex-wrap items-center gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <button onclick="toggleSlotLeader(${teamId}, ${slotIndex}, 'toggle-team-leader')"
                            class="px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${slot.isTeamLeader ? 'bg-amber-400 text-slate-950 border-amber-500' : 'bg-white border-slate-300 text-slate-700'}">
                        ⭐ ${slot.isTeamLeader ? 'Bỏ Lead Tổ' : 'Đặt làm Lead Tổ'}
                    </button>
                    <button onclick="toggleSlotLeader(${teamId}, ${slotIndex}, 'toggle-overall-leader')"
                            class="px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${slot.isOverallLeader ? 'bg-indigo-600 text-white border-indigo-700' : 'bg-white border-slate-300 text-slate-700'}">
                        👑 ${slot.isOverallLeader ? 'Bỏ Tổng Chỉ Huy' : 'Đặt làm Tổng Chỉ Huy'}
                    </button>
                    <button onclick="clearSingleSlot(${teamId}, ${slotIndex}); closeModal()"
                            class="ml-auto px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer">
                        Gỡ khỏi vị trí
                    </button>
                </div>
            ` : ''}

            <div class="space-y-2">
                <div class="text-xs font-extrabold uppercase text-slate-500">
                    ${isPoolSessionActive ? `Thành viên đã ĐK &amp; Dự bị chưa xếp (${unassigned.length})` : `Thành viên chưa xếp tổ (${unassigned.length})`}
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto p-1">
                    ${unassigned.map(renderMemberPickBtn).join('') || `<div class="col-span-3 text-xs text-slate-400 py-2">${isPoolSessionActive ? 'Không còn thành viên đã đăng ký / dự bị nào chưa xếp.' : 'Không còn thành viên nào chưa xếp.'}</div>`}
                </div>
            </div>

            ${unregisteredUnassigned.length > 0 ? `
                <details class="text-xs">
                    <summary class="font-bold text-slate-500 cursor-pointer hover:text-slate-800">Thành viên chưa đăng ký (${unregisteredUnassigned.length})</summary>
                    <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1 mt-2">
                        ${unregisteredUnassigned.map(renderMemberPickBtn).join('')}
                    </div>
                </details>
            ` : ''}

            <details class="text-xs">
                <summary class="font-bold text-slate-500 cursor-pointer hover:text-slate-800">Hoặc chuyển người từ Tổ khác sang (${assigned.length})</summary>
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1 mt-2">
                    ${assigned.map(renderMemberPickBtn).join('')}
                </div>
            </details>
        </div>
    `, 'max-w-2xl');
}

async function assignMemberToExactSlot(teamId, slotIndex, memberId) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/drop-slot`, {
        method: 'POST',
        body: JSON.stringify({
            payload: { type: 'pool-member', memberId },
            targetTeamId: teamId,
            targetSlotIndex: slotIndex
        })
    });
    state.data.activeBoard = res.board;
    closeModal();
    updateTopHeaderInfo();
    renderLineupBuilder();
}

async function changeLineupPreset(presetId) {
    const board = await apiFetch(`/api/lineup/${presetId}`);
    state.data.activeBoard = board;
    updateTopHeaderInfo();
    renderLineupBuilder();
}

async function quickAssignMember(memberId) {
    const b = state.data.activeBoard;
    const allTeams = [...b.mainTeams, ...b.subTeams];
    for (const t of allTeams) {
        const emptySlot = t.slots.find(s => !s.isOccupied);
        if (emptySlot) {
            const res = await apiFetch(`/api/lineup/${b.presetId}/drop-slot`, {
                method: 'POST',
                body: JSON.stringify({
                    payload: { type: 'pool-member', memberId },
                    targetTeamId: t.teamId,
                    targetSlotIndex: emptySlot.slotIndex
                })
            });
            state.data.activeBoard = res.board;
            updateTopHeaderInfo();
            renderLineupBuilder();
            return;
        }
    }
    showToast('Toàn bộ các tổ đã đầy!', 'error');
}

async function clearSingleSlot(teamId, slotIndex) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/slot-action`, {
        method: 'POST',
        body: JSON.stringify({ teamId, slotIndex, action: 'clear' })
    });
    state.data.activeBoard = res.board;
    updateTopHeaderInfo();
    renderLineupBuilder();
}

async function toggleSlotLeader(teamId, slotIndex, action) {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/slot-action`, {
        method: 'POST',
        body: JSON.stringify({ teamId, slotIndex, action })
    });
    state.data.activeBoard = res.board;
    closeModal();
    renderLineupBuilder();
}

async function renameTeamPrompt(teamId, currentName, currentZone) {
    if (!teamId) return;
    const newName = prompt('Nhập tên mới cho Team (VD: Team Trụ 1, Team 3):', currentName);
    if (newName === null || !newName.trim()) return;

    const res = await apiFetch(`/api/lineup/teams/${teamId}`, {
        method: 'PUT',
        body: JSON.stringify({ team_name: newName.trim(), zone_label: currentZone })
    });
    state.data.activeBoard = res.board;
    renderLineupBuilder();
}

async function autoArrangeLineup() {
    const b = state.data.activeBoard;
    const res = await apiFetch(`/api/lineup/${b.presetId}/auto-arrange`, { method: 'POST' });
    state.data.activeBoard = res.board;
    updateTopHeaderInfo();
    renderLineupBuilder();
    showToast('Đã tự động xếp 2 Tố Vấn + 4 Tank/DPS mỗi Team!');
}

function openAddExternalModal() {
    const classes = state.data.classes || [];
    const teams = [...state.data.activeBoard.mainTeams, ...state.data.activeBoard.subTeams];
    const clsOpts = classes.map(c => `<option value="${c.id}">${escapeHtml(c.name)} (${escapeHtml(c.role)})</option>`).join('');
    const teamOpts = teams.map(t => `<option value="${t.teamId}">${escapeHtml(t.zoneLabel)} · ${escapeHtml(t.teamName)} (${t.occupiedCount}/6)</option>`).join('');

    openModal(`
        <form onsubmit="submitAddExternal(event)" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold">+ Thêm Ngoại Binh / Người Mới</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold">✕</button>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Tên nhân vật</label>
                <input id="ext-name" type="text" required placeholder="VD: ĐộcCôCầuBại" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Hệ phái</label>
                    <select id="ext-class" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">${clsOpts}</select>
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Xếp vào Team</label>
                    <select id="ext-team" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">${teamOpts}</select>
                </div>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Combo Kỹ năng / Nhiệm vụ</label>
                <input id="ext-task" type="text" list="combo-presets-list" placeholder="Tự động điền nếu để trống..." class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
            </div>
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">Thêm</button>
            </div>
        </form>
    `, 'max-w-md');
}

async function submitAddExternal(e) {
    e.preventDefault();
    const extName = document.getElementById('ext-name').value.trim();
    const extClass = Number(document.getElementById('ext-class').value);
    const teamId = Number(document.getElementById('ext-team').value);
    const roleTask = document.getElementById('ext-task').value.trim();

    const b = state.data.activeBoard;
    const team = [...b.mainTeams, ...b.subTeams].find(t => t.teamId === teamId);
    const emptySlot = team?.slots.find(s => !s.isOccupied) || team?.slots[5];

    const res = await apiFetch(`/api/lineup/${b.presetId}/drop-slot`, {
        method: 'POST',
        body: JSON.stringify({
            payload: { type: 'external', extName, extClass, roleTask },
            targetTeamId: teamId,
            targetSlotIndex: emptySlot.slotIndex
        })
    });
    state.data.activeBoard = res.board;
    closeModal();
    updateTopHeaderInfo();
    renderLineupBuilder();
    showToast(`Đã thêm ${extName}!`);
}

function formatDateLabelFromSessionClient(session) {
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

function syncPresetDateLabelFromSessionSelect(selectId, inputId) {
    const selVal = document.getElementById(selectId)?.value;
    const inp = document.getElementById(inputId);
    if (!inp || !selVal) return;
    const sess = (state.data?.sessions || []).find(s => Number(s.id) === Number(selVal));
    if (sess) {
        inp.value = formatDateLabelFromSessionClient(sess);
    }
}

function openCreatePresetModal(isClone) {
    const b = state.data.activeBoard;
    const sessions = state.data.sessions || [];
    const defaultSessId = b.sessionId || '';
    const initialSess = defaultSessId ? sessions.find(s => Number(s.id) === Number(defaultSessId)) : null;
    const initialDateLabel = initialSess
        ? formatDateLabelFromSessionClient(initialSess)
        : (isClone ? (b.dateLabel || '') : '');

    const sessOpts = `<option value="">🔓 Không gắn phiên (Bảng tự do · Hiển thị đầy đủ quân số)</option>` + sessions.map(s =>
        `<option value="${s.id}" ${s.id === b.sessionId ? 'selected' : ''}>${s.status === 'open' ? '🟢 ' : '🔴 '}[${escapeHtml(s.event_type)}] ${escapeHtml(s.title)} (${escapeHtml((s.start_time || '').slice(0, 10))})</option>`
    ).join('');

    openModal(`
        <form onsubmit="submitCreatePreset(event, ${isClone ? b.presetId : 'null'})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold">${isClone ? '📋 Sao Chép Đội Hình Tuần Trước' : '+ Tạo Bảng Đội Hình Mới'}</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Tên Đội Hình *</label>
                <input id="new-preset-name" type="text" required value="${escapeHtml(isClone ? b.presetName + ' (Bản sao)' : 'Đội Hình Chiến Thuật Mới')}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold">
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Gắn với Phiên điểm danh (Tự lọc Báo Off + Không ĐK &amp; tự cập nhật ngày)</label>
                <select id="new-preset-sess" onchange="syncPresetDateLabelFromSessionSelect('new-preset-sess', 'new-preset-date-label')" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">${sessOpts}</select>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">📅 Ngày &amp; Phiên hiển thị trên bảng (tự điền theo phiên)</label>
                <input id="new-preset-date-label" type="text" value="${escapeHtml(initialDateLabel)}" placeholder="VD: 23/12/2026: Thứ Tư (Scrim)" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-semibold">
            </div>
            ${isClone ? `
                <label class="flex items-start gap-2 text-xs font-semibold text-slate-700 cursor-pointer bg-amber-50/80 border border-amber-200 rounded-xl px-3 py-2">
                    <input id="new-preset-filter-unreg" type="checkbox" checked class="rounded text-amber-600 mt-0.5">
                    <span>Tự động rút cả người <strong>Báo Off + Không đăng ký</strong> khỏi bảng sao chép (chỉ giữ lại người đã đăng ký &amp; dự bị của phiên đã chọn)</span>
                </label>
            ` : ''}
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold cursor-pointer">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer">${isClone ? 'Sao Chép &amp; Tạo Bảng' : 'Tạo Bảng'}</button>
            </div>
        </form>
    `, 'max-w-lg');
}

async function submitCreatePreset(e, cloneFromId) {
    e.preventDefault();
    const name = document.getElementById('new-preset-name').value.trim();
    const session_id = document.getElementById('new-preset-sess').value;
    const date_label = document.getElementById('new-preset-date-label')?.value?.trim() || '';
    const filter_unregistered = document.getElementById('new-preset-filter-unreg')?.checked ?? true;

    const res = await apiFetch('/api/lineup/presets', {
        method: 'POST',
        body: JSON.stringify({
            name,
            subtitle: '',
            session_id: session_id || null,
            clone_from_id: cloneFromId,
            date_label: date_label || undefined,
            filter_unregistered
        })
    });
    closeModal();
    state.data.activeBoard = res.board;
    await loadBootstrap(true);
    showToast(cloneFromId ? '📋 Đã sao chép bảng, rút người Off + Không ĐK & cập nhật ngày theo phiên!' : 'Đã tạo bảng đội hình!');
}

function openEditPresetModal(targetPresetId = null) {
    const b = state.data?.activeBoard;
    const presets = state.data?.presets || [];
    const sessions = state.data?.sessions || [];
    const presetObj = targetPresetId
        ? presets.find(p => p.id === targetPresetId)
        : (presets.find(p => p.id === b?.presetId) || null);
    if (!b && !presetObj) return;

    const editId = presetObj ? presetObj.id : b.presetId;
    const isCurrent = b && editId === b.presetId;
    const curName = isCurrent ? b.presetName : (presetObj?.name || '');
    const curSessionId = isCurrent ? (b.sessionId || '') : (presetObj?.session_id || '');
    const curDateLabel = isCurrent ? (b.dateLabel || '') : (presetObj?.date_label || '');
    const curContact = isCurrent ? (b.contactNote || '') : (presetObj?.contact_note || '');

    const sessOpts = `<option value="">🔓 Không gắn phiên (Bảng tự do · Hiển thị đầy đủ quân số)</option>` + sessions.map(s =>
        `<option value="${s.id}" ${Number(s.id) === Number(curSessionId) ? 'selected' : ''}>${s.status === 'open' ? '🟢 ' : '🔴 '}[${escapeHtml(s.event_type)}] ${escapeHtml(s.title)} (${escapeHtml((s.start_time || '').slice(0, 10))})</option>`
    ).join('');

    openModal(`
        <form onsubmit="submitEditPreset(event, ${editId})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">✏️ Sửa Thông Tin &amp; Phiên Của Bảng</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Bảng gắn phiên sẽ lọc thành viên theo phiên đó · Không gắn phiên sẽ hiển thị đầy đủ quân số</p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
            </div>

            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Tên Bảng Đội Hình *</label>
                <input id="edit-preset-name" type="text" required value="${escapeHtml(curName)}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold focus:outline-none focus:border-blue-600">
            </div>

            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Gắn với Phiên điểm danh</label>
                <select id="edit-preset-sess" onchange="onEditPresetSessionChange()" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold focus:outline-none focus:border-blue-600">${sessOpts}</select>
                <p class="text-[11px] text-slate-400 mt-1">Chọn phiên để tự cập nhật ngày &amp; lọc Kho quân số theo phiên · Chọn "Không gắn phiên" để xem đầy đủ quân số.</p>
            </div>

            <div id="edit-preset-filter-wrap" class="${curSessionId ? '' : 'hidden'}">
                <label class="flex items-start gap-2 text-xs font-semibold text-slate-700 cursor-pointer bg-amber-50/80 border border-amber-200 rounded-xl px-3 py-2">
                    <input id="edit-preset-filter-off" type="checkbox" class="rounded text-amber-600 mt-0.5">
                    <span>Đồng thời <strong>rút người Báo Off + Không đăng ký</strong> của phiên đã chọn ra khỏi bảng này ngay khi lưu</span>
                </label>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">📅 Ngày &amp; Phiên hiển thị</label>
                    <input id="edit-preset-date-label" type="text" value="${escapeHtml(curDateLabel)}" placeholder="VD: 23/12/2026: Thứ Tư (Scrim)" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold focus:outline-none focus:border-blue-600">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">💬 Liên hệ chỉ huy</label>
                    <input id="edit-preset-contact" type="text" value="${escapeHtml(curContact)}" placeholder="VD: Cần Gì IB Yang" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold focus:outline-none focus:border-blue-600">
                </div>
            </div>

            <div class="flex items-center justify-between pt-2 border-t border-slate-100">
                <button type="button" onclick="openManagePresetsModal()" class="text-xs font-bold text-rose-600 hover:underline cursor-pointer">
                    🗑️ Quản lý / Xóa bảng...
                </button>
                <div class="flex gap-2">
                    <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer">Hủy</button>
                    <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold shadow-xs cursor-pointer">💾 Lưu Thay Đổi</button>
                </div>
            </div>
        </form>
    `, 'max-w-lg');
}

function onEditPresetSessionChange() {
    syncPresetDateLabelFromSessionSelect('edit-preset-sess', 'edit-preset-date-label');
    const sessVal = document.getElementById('edit-preset-sess')?.value || '';
    const wrap = document.getElementById('edit-preset-filter-wrap');
    const cb = document.getElementById('edit-preset-filter-off');
    if (wrap) wrap.classList.toggle('hidden', !sessVal);
    if (cb && !sessVal) cb.checked = false;
}

async function submitEditPreset(e, presetId) {
    e.preventDefault();
    const name = document.getElementById('edit-preset-name')?.value?.trim() || '';
    const sessVal = document.getElementById('edit-preset-sess')?.value || '';
    const date_label = document.getElementById('edit-preset-date-label')?.value?.trim() || '';
    const contact_note = document.getElementById('edit-preset-contact')?.value?.trim() || '';
    const remove_off_and_unregistered = Boolean(sessVal && document.getElementById('edit-preset-filter-off')?.checked);
    if (!name) return;

    try {
        const res = await apiFetch(`/api/lineup/${presetId}/meta`, {
            method: 'PUT',
            body: JSON.stringify({
                name,
                session_id: sessVal ? Number(sessVal) : null,
                date_label,
                subtitle: date_label,
                contact_note,
                remove_off_and_unregistered
            })
        });
        if (Array.isArray(res.presets)) state.data.presets = res.presets;
        if (state.data.activeBoard?.presetId === presetId && res.board) {
            state.data.activeBoard = res.board;
        }
        closeModal();
        updateTopHeaderInfo();
        renderLineupBuilder();
        const extraMsg = res.removedCount > 0 ? ` & đã rút ${res.removedCount} người Off/Không ĐK` : '';
        showToast(`✏️ Đã cập nhật bảng "${name}"${extraMsg}!`);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openManagePresetsModal() {
    const b = state.data?.activeBoard;
    const presets = state.data?.presets || [];
    const sessions = state.data?.sessions || [];
    if (!b) return;

    const canDelete = presets.length > 1;
    const listHtml = presets.map(p => {
        const isCurrent = p.id === b.presetId;
        const linkedSess = p.session_id ? sessions.find(s => Number(s.id) === Number(p.session_id)) : null;
        const sessBadge = linkedSess
            ? `<span class="px-1.5 py-0.5 rounded ${linkedSess.status === 'open' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200'} text-[10px] font-bold truncate max-w-[170px]" title="${escapeHtml(linkedSess.title)}">${linkedSess.status === 'open' ? '🟢' : '🔴'} ${escapeHtml(linkedSess.title)}</span>`
            : `<span class="px-1.5 py-0.5 rounded bg-slate-50 text-slate-500 border border-slate-200 text-[10px] font-semibold shrink-0">🔓 Tự do</span>`;
        return `
            <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${isCurrent ? 'bg-blue-50/70 border-blue-300' : 'bg-white border-slate-200'}">
                <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span class="font-extrabold text-slate-900 truncate">${escapeHtml(p.name)}</span>
                    ${isCurrent ? '<span class="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold shrink-0">Đang mở</span>' : ''}
                    ${sessBadge}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" onclick="openEditPresetModal(${p.id})"
                            class="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer">
                        ✏️ Sửa
                    </button>
                    <button type="button"
                            ${canDelete ? '' : 'disabled'}
                            onclick="deleteLineupPreset(${p.id}, true)"
                            title="${canDelete ? 'Xóa vĩnh viễn bảng đội hình này' : 'Phải giữ lại ít nhất 1 bảng đội hình'}"
                            class="px-2.5 py-1 rounded-lg text-[11px] font-bold ${canDelete ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer' : 'bg-slate-100 text-slate-300 cursor-not-allowed'}">
                        Xóa
                    </button>
                </div>
            </div>
        `;
    }).join('');

    openModal(`
        <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">🗑️ Quản Lý &amp; Xóa Bảng Đội Hình</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Chọn xóa bảng đang mở hoặc dọn nhanh các bảng cũ / bản sao không dùng</p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
            </div>

            <div class="bg-rose-50/80 border border-rose-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div class="min-w-0">
                    <div class="text-[11px] font-bold uppercase tracking-wider text-rose-700">Bảng đang mở</div>
                    <div class="text-sm font-extrabold text-slate-900 truncate">${escapeHtml(b.presetName)}</div>
                </div>
                <button type="button"
                        ${canDelete ? '' : 'disabled'}
                        onclick="deleteLineupPreset(${b.presetId}, false)"
                        class="px-3.5 py-2 rounded-lg text-xs font-extrabold transition shrink-0 ${canDelete ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs cursor-pointer' : 'bg-slate-200 text-slate-400 cursor-not-allowed'}">
                    ${canDelete ? '🗑️ Xóa Bảng Đang Mở' : 'Cần giữ ít nhất 1 bảng'}
                </button>
            </div>

            <div class="space-y-2">
                <div class="text-xs font-extrabold text-slate-700">Tất cả bảng đội hình (${presets.length} bảng):</div>
                <div class="max-h-64 overflow-y-auto space-y-1.5 pr-0.5">
                    ${listHtml}
                </div>
            </div>

            <div class="flex justify-end pt-1">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer">Đóng</button>
            </div>
        </div>
    `, 'max-w-lg');
}

async function renamePresetFromModal(presetId) {
    const preset = (state.data?.presets || []).find(p => p.id === presetId);
    if (!preset) return;
    const nextName = prompt('Nhập tên mới cho bảng đội hình:', preset.name);
    if (nextName === null || !nextName.trim() || nextName.trim() === preset.name) return;
    try {
        const res = await apiFetch(`/api/lineup/${presetId}/meta`, {
            method: 'PUT',
            body: JSON.stringify({ name: nextName.trim() })
        });
        preset.name = nextName.trim();
        if (state.data.activeBoard?.presetId === presetId && res.board) {
            state.data.activeBoard = res.board;
        }
        renderLineupBuilder();
        openManagePresetsModal();
        showToast(`Đã đổi tên thành "${nextName.trim()}"!`);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteLineupPreset(presetId, askConfirm = true) {
    const presets = state.data?.presets || [];
    if (presets.length <= 1) {
        showToast('Phải giữ lại ít nhất 1 bảng đội hình.', 'error');
        return;
    }
    const target = presets.find(p => p.id === presetId);
    const targetName = target?.name || `#${presetId}`;
    if (askConfirm && !confirm(`Xóa vĩnh viễn bảng đội hình "${targetName}"? Hành động này không thể hoàn tác.`)) {
        return;
    }

    const wasActive = state.data.activeBoard?.presetId === presetId;
    try {
        const res = await apiFetch(`/api/lineup/${presetId}`, { method: 'DELETE' });
        if (Array.isArray(res.presets)) {
            state.data.presets = res.presets;
        } else {
            state.data.presets = presets.filter(p => p.id !== presetId);
        }
        if (wasActive && res.board) {
            state.data.activeBoard = res.board;
        }
        updateTopHeaderInfo();
        renderLineupBuilder();
        if (wasActive) {
            closeModal();
        } else {
            openManagePresetsModal();
        }
        showToast(res.message || `🗑️ Đã xóa bảng "${targetName}"!`);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function getDefaultChannelForEventType(eventType) {
    const s = state.data?.settings || {};
    const isScrim = /scrim/i.test(String(eventType || ''));
    if (isScrim) {
        return s.scrim_channel_id || s.default_attendance_channel_id || '';
    }
    return s.bangchien_channel_id || s.default_attendance_channel_id || '';
}

function selectLineupChannelPreset(type) {
    const targetCh = getDefaultChannelForEventType(type);
    const el = document.getElementById('discord-lineup-ch');
    if (el && targetCh) el.value = targetCh;
    const bcBtn = document.getElementById('btn-ch-bc');
    const scBtn = document.getElementById('btn-ch-scrim');
    if (bcBtn && scBtn) {
        const isScrim = type === 'Scrim';
        bcBtn.className = `px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${!isScrim ? 'bg-amber-500 text-white border-amber-600' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'}`;
        scBtn.className = `px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${isScrim ? 'bg-indigo-600 text-white border-indigo-700' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'}`;
    }
}

async function previewAndDownloadLineupModal() {
    const b = state.data.activeBoard;
    const channels = state.data.channels || [];
    const linkedSess = (state.data.sessions || []).find(s => s.id === b.sessionId);
    const isScrimBoard = linkedSess
        ? /scrim/i.test(linkedSess.event_type || '')
        : /scrim/i.test(`${b.presetName || ''} ${b.dateLabel || ''}`);
    const defaultCh = getDefaultChannelForEventType(isScrimBoard ? 'Scrim' : 'Bang Chiến')
        || state.data.settings.default_lineup_channel_id
        || '';

    const chInputHtml = channels.length > 0
        ? `<select id="discord-lineup-ch" class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
            ${channels.map(c => `<option value="${c.id}" ${c.id === defaultCh ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('')}
           </select>`
        : `<input id="discord-lineup-ch" type="text" value="${escapeHtml(defaultCh)}" placeholder="Discord Channel ID..." class="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold w-48">`;

    openModal(`
        <div class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold">Xuất Ảnh Bảng Chiến Thuật 60vs60 (Độ phân giải 2× Sắc Nét)</h3>
                    <p class="text-xs text-slate-500">Tự động chọn kênh <strong>${isScrimBoard ? 'Scrim' : 'Bang Chiến'}</strong> theo cấu hình — bạn có thể bấm chuyển nhanh bên dưới</p>
                </div>
                <button onclick="closeModal()" class="text-slate-400 font-bold">✕</button>
            </div>

            <div class="bg-slate-100 rounded-xl p-2 border border-slate-200 max-h-[56vh] overflow-auto flex items-center justify-center">
                <img id="lineup-preview-img" alt="Đang vẽ ảnh..." class="max-w-full h-auto rounded-lg shadow">
            </div>

            <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2.5">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">💬 Lời nhắn kèm theo khi gửi &amp; Ping trên Discord</label>
                    <input id="discord-lineup-msg" type="text"
                           value="📢 Đội hình mới ra lò rồi nè! Anh em xem mình đang ở tổ nào, đánh combo gì và nghe lệnh Lead nào nha. Có gì thắc mắc cứ hỏi trong kênh nhé 🙌"
                           placeholder="Nhập lời nhắn thông báo cho anh em..."
                           class="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:border-blue-500">
                </div>

                <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div class="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                        <div class="inline-flex items-center gap-1">
                            <button id="btn-ch-bc" type="button" onclick="selectLineupChannelPreset('Bang Chiến')"
                                    class="px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${!isScrimBoard ? 'bg-amber-500 text-white border-amber-600' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'}">
                                ⚔️ Kênh Bang Chiến
                            </button>
                            <button id="btn-ch-scrim" type="button" onclick="selectLineupChannelPreset('Scrim')"
                                    class="px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${isScrimBoard ? 'bg-indigo-600 text-white border-indigo-700' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'}">
                                🎯 Kênh Scrim
                            </button>
                        </div>
                        ${chInputHtml}
                        <label class="inline-flex items-center gap-1.5 cursor-pointer ml-1">
                            <input id="chk-ping-role" type="checkbox" checked class="rounded">
                            <span>Ping (${escapeHtml(state.data.settings.event_role_id ? '@' + state.data.settings.event_role_id.replace(/^@/, '') : 'Chưa đặt')})</span>
                        </label>
                    </div>

                    <div class="flex items-center gap-2">
                        <a href="/api/lineup/${b.presetId}/export-tactical.xlsx" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-4 py-2 rounded-lg transition">
                            Tải File Excel (.xlsx)
                        </a>
                        <button onclick="window.guildHubLineup.downloadLastLineupImage()" class="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs px-4 py-2 rounded-lg transition cursor-pointer">
                            Tải Ảnh PNG (2×)
                        </button>
                        <button onclick="sendLineupImageNow()" class="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-4 py-2 rounded-lg transition cursor-pointer">
                            🔔 Gửi &amp; Ping Vào Discord
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `, 'max-w-7xl');

    await refreshCanvasPreview();
}

async function refreshCanvasPreview() {
    const b = { ...state.data.activeBoard, includeSubTeams: false };
    await window.guildHubLineup.renderLineupPreview('lineup-preview-img', JSON.stringify(b));
}

async function sendLineupImageNow() {
    const b = state.data.activeBoard;
    const channelId = document.getElementById('discord-lineup-ch')?.value?.trim() || '';
    const includeSub = false;
    const pingRole = document.getElementById('chk-ping-role')?.checked ?? true;
    const customMessage = document.getElementById('discord-lineup-msg')?.value?.trim() || '';

    const res = await window.guildHubLineup.uploadLastLineupImageToDiscord(
        state.data.settings.discord_guild_id || '',
        channelId,
        String(b.presetId),
        includeSub,
        pingRole,
        customMessage
    );
    if (res.success) showToast(res.message);
    else showToast(res.message, 'error');
}

// ======================== 2. SCHEDULE & ATTENDANCE VIEW ========================

async function renderScheduleTab() {
    const { sessions } = state.data;
    if (!state.selectedSessionId && sessions.length > 0) {
        state.selectedSessionId = sessions[0].id;
    }

    if (state.selectedSessionId) {
        try {
            state.sessionDetail = await apiFetch(`/api/sessions/${state.selectedSessionId}`);
        } catch (_) {
            state.sessionDetail = null;
        }
    }

    const sessionListHtml = sessions.map(s => {
        const isSel = s.id === state.selectedSessionId;
        const badge = s.status === 'open'
            ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Đang mở</span>`
            : `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-500">Đã đóng</span>`;
        return `
            <div onclick="selectSession(${s.id})"
                 class="p-4 rounded-xl bg-white border transition cursor-pointer ${isSel ? 'border-blue-600 shadow-sm' : 'border-slate-200 hover:border-slate-300'}">
                <div class="flex items-center justify-between gap-2">
                    <span class="text-[10px] font-extrabold uppercase tracking-wider text-blue-600">${escapeHtml(s.event_type)}</span>
                    ${badge}
                </div>
                <div class="text-sm font-extrabold text-slate-900 mt-1">${escapeHtml(s.title)}</div>
                <div class="text-xs text-slate-500 mt-1">Giờ tập trung: ${escapeHtml(s.start_time.replace('T', ' '))}</div>
                <div class="flex items-center justify-between mt-2.5 pt-2 border-t border-slate-100 text-xs font-semibold">
                    <span>Chính thức: <strong class="text-blue-600">${s.going_count}/60</strong> (+${s.sub_count} dự bị)</span>
                    <span class="text-slate-400">${s.tank_count}T · ${s.dps_count}D · ${s.heal_count}H</span>
                </div>
            </div>
        `;
    }).join('');

    let detailHtml = `<div class="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-400">Chọn một phiên bên trái</div>`;
    if (state.sessionDetail) {
        const { session, attendances } = state.sessionDetail;
        const attByMember = new Map(attendances.map(a => [a.member_id, a]));
        const allMembers = state.data.members.filter(m => m.is_active);

        const memberRowsHtml = allMembers.map(m => {
            const att = attByMember.get(m.id);
            const st = att ? att.status : 'none';
            const pal = getClassPalette(m.class_code);
            const btnClass = (val, activeColor) => st === val
                ? `${activeColor} text-white font-bold`
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200 font-medium';

            return `
                <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                    <td class="py-2 px-3 font-bold text-xs">
                        <div class="flex items-center gap-2">
                            <span class="w-5 h-5 rounded flex items-center justify-center shrink-0" style="background:${pal.iconBg}">
                                <img src="${escapeHtml(m.class_icon_url)}" class="w-3.5 h-3.5 object-contain">
                            </span>
                            <span>${escapeHtml(m.ign)}</span>
                        </div>
                    </td>
                    <td class="py-2 px-3">
                        <span class="text-[11px] font-bold px-2 py-0.5 rounded border" style="background:${pal.bg}; color:${pal.text}; border-color:${pal.border}">
                            ${escapeHtml(m.class_name)}
                        </span>
                    </td>
                    <td class="py-2 px-3 text-xs text-slate-500">${escapeHtml(m.default_combo || '')}</td>
                    <td class="py-2 px-3">
                        <div class="flex items-center gap-1 flex-wrap">
                            <button onclick="setMemberAttendance(${session.id}, ${m.id}, ${m.class_id}, 'going')" class="px-2.5 py-1 rounded text-[11px] transition cursor-pointer ${btnClass('going', 'bg-emerald-600')}">Tham gia</button>
                            <button onclick="setMemberAttendance(${session.id}, ${m.id}, ${m.class_id}, 'sub')" class="px-2.5 py-1 rounded text-[11px] transition cursor-pointer ${btnClass('sub', 'bg-sky-600')}">Dự bị</button>
                            <button onclick="setMemberAttendance(${session.id}, ${m.id}, ${m.class_id}, 'late')" class="px-2.5 py-1 rounded text-[11px] transition cursor-pointer ${btnClass('late', 'bg-amber-500')}">Trễ</button>
                            <button onclick="setMemberAttendance(${session.id}, ${m.id}, ${m.class_id}, 'absent')" class="px-2.5 py-1 rounded text-[11px] transition cursor-pointer ${btnClass('absent', 'bg-rose-600')}">Vắng</button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        detailHtml = `
            <div class="bg-white rounded-xl border border-slate-200 p-5 space-y-4 shadow-2xs">
                <div class="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                    <div>
                        <h2 class="text-lg font-extrabold text-slate-900">${escapeHtml(session.title)}</h2>
                        <p class="text-xs text-slate-500 mt-1">
                            Giờ tập trung: <strong class="text-blue-600">${escapeHtml(session.start_time.replace('T', ' '))}</strong> · Đóng form: <strong>${escapeHtml(session.close_time.replace('T', ' '))}</strong>
                        </p>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <button onclick="openEditSessionModal(${session.id})" class="bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 text-xs font-bold px-3 py-2 rounded-lg cursor-pointer">
                            ✏️ Chỉnh sửa
                        </button>
                        <button onclick="openPostSessionDiscordModal(${session.id})" class="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-3.5 py-2 rounded-lg cursor-pointer">
                            ${session.discord_message_id ? '📝 Cập nhật Form Discord' : '📢 Đăng Form Điểm Danh Discord'}
                        </button>
                        <button onclick="openSummonDiscordModal(${session.id})" class="bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold px-3.5 py-2 rounded-lg cursor-pointer">
                            🔔 Gửi Ping Triệu Tập
                        </button>
                        <button onclick="deleteSession(${session.id})" class="px-3 py-2 rounded-lg bg-rose-50 text-rose-600 text-xs font-bold cursor-pointer">Xóa</button>
                    </div>
                </div>

                <div class="max-h-[560px] overflow-y-auto rounded-lg border border-slate-200">
                    <table class="w-full text-left border-collapse">
                        <thead class="bg-slate-50 sticky top-0 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                            <tr>
                                <th class="py-2.5 px-3">Thành Viên</th>
                                <th class="py-2.5 px-3">Hệ Phái</th>
                                <th class="py-2.5 px-3">Combo Mặc Định</th>
                                <th class="py-2.5 px-3">Trạng Thái</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${memberRowsHtml}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }

    const el = document.getElementById('tab-schedule');
    el.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-4">
            <div>
                <h1 class="text-lg font-extrabold text-slate-900">Lịch Hoạt Động &amp; Điểm Danh Discord</h1>
                <p class="text-xs text-slate-500">Đăng form điểm danh lên Discord, tự động đóng form và tag triệu tập khi đến giờ</p>
            </div>
            <button onclick="openCreateSessionModal()" class="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-4 py-2 rounded-lg cursor-pointer">
                + Tạo Phiên Mới
            </button>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div class="lg:col-span-4 space-y-2.5">${sessionListHtml}</div>
            <div class="lg:col-span-8">${detailHtml}</div>
        </div>
    `;
}

async function selectSession(id) {
    state.selectedSessionId = id;
    await renderScheduleTab();
}

async function setMemberAttendance(sessionId, memberId, classId, status) {
    await apiFetch(`/api/sessions/${sessionId}/attendance`, {
        method: 'POST',
        body: JSON.stringify({ member_id: memberId, class_id: classId, status })
    });
    await loadBootstrap(true);
}

function buildDiscordChannelSelectHtml(inputId, selectedChannelId) {
    const channels = state.data.channels || [];
    const fallbackCh = selectedChannelId || state.data.settings.default_attendance_channel_id || '';
    if (channels.length > 0) {
        return `<select id="${inputId}" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900">
            ${channels.map(c => `<option value="${c.id}" ${c.id === fallbackCh ? 'selected' : ''}>#${escapeHtml(c.name)}</option>`).join('')}
        </select>`;
    }
    return `<input id="${inputId}" type="text" value="${escapeHtml(fallbackCh)}" placeholder="Nhập ID kênh Discord..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold">`;
}

function openPostSessionDiscordModal(sessionId) {
    const session = (state.data.sessions || []).find(s => s.id === sessionId) || state.sessionDetail?.session;
    if (!session) return;
    const isUpdate = Boolean(session.discord_message_id);
    const defaultMsg = `🔔 **Mở điểm danh ${session.event_type}: ${session.title}** — anh em bấm chọn hệ phái bên dưới giúp mình nhé, ai bận thì báo vắng sớm để mình sắp đội hình!`;
    const roleLabel = state.data.settings.event_role_id
        ? '@' + state.data.settings.event_role_id.replace(/^@/, '')
        : 'Chưa cấu hình Role';

    openModal(`
        <form onsubmit="submitPostSessionToDiscord(event, ${session.id})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">${isUpdate ? '📝 Cập Nhật Form Điểm Danh Discord' : '📢 Đăng Form Điểm Danh & Ping Discord'}</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Phiên: <strong>${escapeHtml(session.title)}</strong></p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">
                    Kênh Discord nhận Form
                    <span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${/scrim/i.test(session.event_type) ? 'bg-indigo-100 text-indigo-700' : 'bg-amber-100 text-amber-800'}">
                        ${/scrim/i.test(session.event_type) ? '🎯 Kênh Scrim' : '⚔️ Kênh Bang Chiến'}
                    </span>
                </label>
                ${buildDiscordChannelSelectHtml('post-disc-channel', isUpdate ? (session.channel_id || getDefaultChannelForEventType(session.event_type)) : (getDefaultChannelForEventType(session.event_type) || session.channel_id))}
            </div>

            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">💬 Lời nhắn đính kèm phía trên Form</label>
                <textarea id="post-disc-msg" rows="3" placeholder="Nhập lời nhắn cho thành viên khi đăng form..."
                          class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:outline-none focus:border-blue-500">${escapeHtml(defaultMsg)}</textarea>
            </div>

            <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
                <input id="post-disc-ping-role" type="checkbox" ${isUpdate ? '' : 'checked'} class="rounded text-blue-600">
                <span>Tag Ping Role sự kiện (<strong>${escapeHtml(roleLabel)}</strong>)</span>
            </label>

            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold text-slate-600 cursor-pointer">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer">
                    ${isUpdate ? 'Lưu & Cập Nhật Lên Discord' : 'Đăng Form & Gửi Ping'}
                </button>
            </div>
        </form>
    `, 'max-w-lg');
}

async function submitPostSessionToDiscord(e, sessionId) {
    e.preventDefault();
    const channelId = document.getElementById('post-disc-channel')?.value?.trim() || '';
    const customMessage = document.getElementById('post-disc-msg')?.value?.trim() || '';
    const pingRole = document.getElementById('post-disc-ping-role')?.checked ?? true;

    try {
        const res = await apiFetch(`/api/sessions/${sessionId}/post-discord`, {
            method: 'POST',
            body: JSON.stringify({ channelId, customMessage, pingRole })
        });
        closeModal();
        showToast(res.message);
        await loadBootstrap(true);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openSummonDiscordModal(sessionId) {
    const session = (state.data.sessions || []).find(s => s.id === sessionId) || state.sessionDetail?.session;
    if (!session) return;

    const attendances = state.sessionDetail?.session?.id === sessionId ? (state.sessionDetail.attendances || []) : [];
    const goingCount = attendances.filter(a => a.status === 'going').length;
    const subCount = attendances.filter(a => a.status === 'sub').length;
    const lateCount = attendances.filter(a => a.status === 'late').length;

    const defaultPingMsg = (session.ping_message || '').trim()
        || `🔔 **Tới giờ rồi anh em ơi! ${session.event_type} — ${session.title}**\nAnh em vào Voice Discord và lên map tập trung giúp mình nhé, cả nhà đang chờ đủ quân để xuất phát 💪`;
    const roleLabel = state.data.settings.event_role_id
        ? '@' + state.data.settings.event_role_id.replace(/^@/, '')
        : 'Chưa cấu hình Role';

    const quickPresets = [
        `🔔 Tới giờ rồi anh em ơi! ${session.title} bắt đầu, mọi người vào Voice và lên map tập trung giúp mình nhé 💪`,
        `⏰ Còn khoảng 10 phút nữa là vào ${session.title} rồi! Anh em chính thức và dự bị nhớ online sớm, vào tổ đội nghe Lead dặn nhé 😉`,
        `📢 Anh em xem lại đội hình nha: mình ở tổ nào, đánh combo gì, rồi chỉnh sẵn kỹ năng và vào Voice của tổ mình giúp Lead nhé 🙌`
    ];

    openModal(`
        <form onsubmit="submitSummonDiscord(event, ${session.id})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">🔔 Gửi Ping Triệu Tập Thành Viên Discord</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Nhập nội dung lời nhắn muốn thông báo kèm tag thành viên</p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>

            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">
                    Kênh Discord gửi Ping
                    <span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${/scrim/i.test(session.event_type) ? 'bg-indigo-100 text-indigo-700' : 'bg-amber-100 text-amber-800'}">
                        ${/scrim/i.test(session.event_type) ? '🎯 Kênh Scrim' : '⚔️ Kênh Bang Chiến'}
                    </span>
                </label>
                ${buildDiscordChannelSelectHtml('summon-disc-channel', getDefaultChannelForEventType(session.event_type) || session.channel_id)}
            </div>

            <div>
                <div class="flex items-center justify-between mb-1">
                    <label class="block text-xs font-bold text-slate-700">💬 Lời nhắn triệu tập (Tùy chỉnh tự do)</label>
                    <span class="text-[11px] text-slate-400">Hỗ trợ xuống dòng &amp; in đậm Discord</span>
                </div>
                <textarea id="summon-disc-msg" rows="4" required placeholder="Nhập lời nhắn muốn gửi khi Ping anh em..."
                          class="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:outline-none focus:border-amber-500">${escapeHtml(defaultPingMsg)}</textarea>
                <div class="flex flex-wrap gap-1.5 mt-2">
                    <button type="button" onclick="document.getElementById('summon-disc-msg').value = ${escapeHtml(JSON.stringify(quickPresets[0]))}"
                            class="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 cursor-pointer">
                        ⚡ Mẫu: Tới giờ tập trung
                    </button>
                    <button type="button" onclick="document.getElementById('summon-disc-msg').value = ${escapeHtml(JSON.stringify(quickPresets[1]))}"
                            class="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 cursor-pointer">
                        ⏰ Mẫu: Nhắc trước 10 phút
                    </button>
                    <button type="button" onclick="document.getElementById('summon-disc-msg').value = ${escapeHtml(JSON.stringify(quickPresets[2]))}"
                            class="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 cursor-pointer">
                        🛡️ Mẫu: Xem đội hình &amp; vào Voice
                    </button>
                </div>
            </div>

            <div class="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <div class="text-xs font-bold text-slate-700">🎯 Đối tượng được Tag trong tin nhắn:</div>
                <div class="flex flex-wrap gap-3 text-xs font-semibold text-slate-700">
                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input id="summon-st-going" type="checkbox" checked class="rounded text-emerald-600">
                        <span>Chính thức (${goingCount})</span>
                    </label>
                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input id="summon-st-sub" type="checkbox" checked class="rounded text-sky-600">
                        <span>Dự bị (${subCount})</span>
                    </label>
                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input id="summon-st-late" type="checkbox" checked class="rounded text-amber-500">
                        <span>Báo trễ (${lateCount})</span>
                    </label>
                    <label class="inline-flex items-center gap-1.5 cursor-pointer">
                        <input id="summon-ping-role" type="checkbox" checked class="rounded text-blue-600">
                        <span>Tag Role (${escapeHtml(roleLabel)})</span>
                    </label>
                </div>
            </div>

            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold text-slate-600 cursor-pointer">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold shadow-sm cursor-pointer">
                    🔔 Gửi Ping Lên Discord Ngay
                </button>
            </div>
        </form>
    `, 'max-w-xl');
}

async function submitSummonDiscord(e, sessionId) {
    e.preventDefault();
    const channelId = document.getElementById('summon-disc-channel')?.value?.trim() || '';
    const customMessage = document.getElementById('summon-disc-msg')?.value?.trim() || '';
    const pingRole = document.getElementById('summon-ping-role')?.checked ?? true;

    const statuses = [];
    if (document.getElementById('summon-st-going')?.checked) statuses.push('going');
    if (document.getElementById('summon-st-sub')?.checked) statuses.push('sub');
    if (document.getElementById('summon-st-late')?.checked) statuses.push('late');

    try {
        const res = await apiFetch(`/api/sessions/${sessionId}/summon-discord`, {
            method: 'POST',
            body: JSON.stringify({ channelId, customMessage, pingRole, statuses })
        });
        closeModal();
        showToast(res.message);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function deleteSession(sessionId) {
    if (!confirm('Xóa phiên hoạt động này?')) return;
    await apiFetch(`/api/sessions/${sessionId}`, { method: 'DELETE' });
    state.selectedSessionId = null;
    await loadBootstrap(true);
    showToast('Đã xóa phiên hoạt động.');
}

function formatDateTimeForInput(str) {
    if (!str) return '';
    const cleaned = String(str).trim().replace(' ', 'T');
    return cleaned.slice(0, 16);
}

function openEditSessionModal(sessionId) {
    const session = (state.data.sessions || []).find(s => Number(s.id) === Number(sessionId));
    if (!session) {
        showToast('Không tìm thấy phiên hoạt động', 'error');
        return;
    }

    const startVal = formatDateTimeForInput(session.start_time);
    const closeVal = formatDateTimeForInput(session.close_time);
    const hasDiscordMsg = Boolean(session.discord_message_id);

    openModal(`
        <form onsubmit="submitEditSession(event, ${session.id})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold text-slate-900">✏️ Chỉnh Sửa Lịch Phiên Hoạt Động</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-slate-700 font-bold cursor-pointer">✕</button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div class="sm:col-span-2">
                    <label class="block text-xs font-bold text-slate-700 mb-1">Tiêu đề phiên</label>
                    <input id="edit-sess-title" type="text" required value="${escapeHtml(session.title || '')}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:border-blue-500">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Loại</label>
                    <select id="edit-sess-type" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">
                        <option value="Bang Chiến" ${session.event_type === 'Bang Chiến' ? 'selected' : ''}>Bang Chiến</option>
                        <option value="Scrim" ${session.event_type === 'Scrim' ? 'selected' : ''}>Scrim</option>
                    </select>
                </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">📅 Ngày &amp; Giờ tập trung</label>
                    <input id="edit-sess-start" type="datetime-local" required value="${escapeHtml(startVal)}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:border-blue-500">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">🔒 Ngày &amp; Giờ đóng form</label>
                    <input id="edit-sess-close" type="datetime-local" required value="${escapeHtml(closeVal)}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:border-blue-500">
                </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Trạng thái phiên</label>
                    <select id="edit-sess-status" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">
                        <option value="open" ${session.status === 'open' ? 'selected' : ''}>🟢 Đang mở đăng ký</option>
                        <option value="closed" ${session.status !== 'open' ? 'selected' : ''}>🔴 Đã đóng form</option>
                    </select>
                </div>
                <div class="flex items-end pb-1">
                    <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                        <input id="edit-sess-autoclose" type="checkbox" ${session.auto_close ? 'checked' : ''} class="rounded">
                        <span>Tự động đóng form khi đến giờ</span>
                    </label>
                </div>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Ghi chú hiển thị trên Form</label>
                <input id="edit-sess-notes" type="text" value="${escapeHtml(session.notes || '')}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:border-blue-500">
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">💬 Lời nhắn khi gửi Ping triệu tập</label>
                <textarea id="edit-sess-ping-msg" rows="2" placeholder="VD: Anh em tập trung vào Voice Discord Tổ mình và lên map ngay nhé!" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:border-blue-500">${escapeHtml(session.ping_message || '')}</textarea>
            </div>
            ${hasDiscordMsg ? `
                <label class="flex items-center gap-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2 cursor-pointer">
                    <input id="edit-sess-sync-discord" type="checkbox" checked class="rounded accent-indigo-600">
                    <span>Tự động cập nhật lại ngày/giờ trên Form Discord đã đăng</span>
                </label>
            ` : ''}
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold cursor-pointer">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer">💾 Lưu Thay Đổi</button>
            </div>
        </form>
    `, 'max-w-lg');
}

async function submitEditSession(e, sessionId) {
    e.preventDefault();
    try {
        const res = await apiFetch(`/api/sessions/${sessionId}`, {
            method: 'PUT',
            body: JSON.stringify({
                title: document.getElementById('edit-sess-title').value.trim(),
                event_type: document.getElementById('edit-sess-type').value,
                start_time: document.getElementById('edit-sess-start').value,
                close_time: document.getElementById('edit-sess-close').value,
                status: document.getElementById('edit-sess-status').value,
                auto_close: document.getElementById('edit-sess-autoclose').checked,
                notes: document.getElementById('edit-sess-notes').value.trim(),
                ping_message: document.getElementById('edit-sess-ping-msg')?.value?.trim() || '',
                sync_discord: Boolean(document.getElementById('edit-sess-sync-discord')?.checked)
            })
        });
        closeModal();
        await loadBootstrap(true);
        showToast(res.message || 'Đã cập nhật lịch phiên!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openCreateSessionModal() {
    const now = new Date();
    const tzOffsetMs = now.getTimezoneOffset() * 60000;
    const startStr = new Date(now.getTime() - tzOffsetMs + 3600000 * 4).toISOString().slice(0, 16);
    const closeStr = new Date(now.getTime() - tzOffsetMs + 3600000 * 3.5).toISOString().slice(0, 16);

    openModal(`
        <form onsubmit="submitCreateSession(event)" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold">Tạo Phiên Bang Chiến / Scrim Mới</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold">✕</button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div class="sm:col-span-2">
                    <label class="block text-xs font-bold text-slate-700 mb-1">Tiêu đề phiên</label>
                    <input id="sess-title" type="text" required placeholder="VD: 26/11/2026: Thứ Năm (Scrim)" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Loại</label>
                    <select id="sess-type" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">
                        <option value="Bang Chiến">Bang Chiến</option>
                        <option value="Scrim">Scrim</option>
                    </select>
                </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Giờ tập trung</label>
                    <input id="sess-start" type="datetime-local" required value="${startStr}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Giờ đóng form</label>
                    <input id="sess-close" type="datetime-local" required value="${closeStr}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
                </div>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Ghi chú hiển thị trên Form</label>
                <input id="sess-notes" type="text" value="Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">💬 Lời nhắn khi gửi Ping triệu tập (Tự động hoặc bấm tay)</label>
                <textarea id="sess-ping-msg" rows="2" placeholder="VD: Anh em tập trung vào Voice Discord Tổ mình và lên map ngay nhé!" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"></textarea>
            </div>
            <label class="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input id="sess-seed" type="checkbox" checked class="rounded">
                <span>Điền sẵn toàn bộ thành viên vào danh sách Tham gia</span>
            </label>
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">Tạo Phiên</button>
            </div>
        </form>
    `, 'max-w-lg');
}

async function submitCreateSession(e) {
    e.preventDefault();
    const res = await apiFetch('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({
            title: document.getElementById('sess-title').value.trim(),
            event_type: document.getElementById('sess-type').value,
            start_time: document.getElementById('sess-start').value,
            close_time: document.getElementById('sess-close').value,
            notes: document.getElementById('sess-notes').value.trim(),
            ping_message: document.getElementById('sess-ping-msg')?.value?.trim() || '',
            auto_close: true,
            auto_ping: true,
            seed_all_members: document.getElementById('sess-seed').checked
        })
    });
    closeModal();
    state.selectedSessionId = res.sessionId;
    await loadBootstrap(true);
    showToast('Đã tạo phiên mới!');
}

// ======================== 3. MEMBERS & DEFAULT COMBO VIEW ========================

function getGuildRoleRank(m) {
    const r = String(m?.role_in_guild || '').toLowerCase();
    if (r.includes('đương gia') || r.includes('duong gia') || m?.is_lead) return 0;
    if (r.includes('cán bộ') || r.includes('can bo') || r.includes('lead') || r.includes('phó bang') || r.includes('bang chủ')) return 1;
    return 2;
}

async function quickUpdateMemberGuildRole(memberId, newRole) {
    try {
        const res = await apiFetch(`/api/members/${memberId}/role`, {
            method: 'PUT',
            body: JSON.stringify({ role_in_guild: newRole })
        });
        await loadBootstrap(true);
        showToast(res.message || 'Đã cập nhật vai trò!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function changeLineupSession(sessionVal) {
    const b = state.data.activeBoard;
    const session_id = sessionVal ? Number(sessionVal) : null;
    try {
        const res = await apiFetch(`/api/lineup/${b.presetId}/meta`, {
            method: 'PUT',
            body: JSON.stringify({ session_id })
        });
        if (Array.isArray(res.presets)) state.data.presets = res.presets;
        state.data.activeBoard = res.board;
        updateTopHeaderInfo();
        renderLineupBuilder();
        showToast(!res.board.sessionId
            ? '🔓 Đã gỡ phiên — bảng tự do hiển thị đầy đủ toàn bộ quân số.'
            : (res.board.isPoolSessionActive
                ? `🟢 Đã gắn bảng theo phiên "${res.board.effectiveSessionTitle}" (chỉ hiện Đã ĐK + Dự bị & đã cập nhật ngày).`
                : `🔴 Đã gắn bảng theo phiên đã đóng "${res.board.effectiveSessionTitle}" (hiển thị đầy đủ quân số).`));
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function isEligibleForPoolDrawer(member, board = state.data?.activeBoard) {
    if (!board || !board.isPoolSessionActive) return true;
    const st = member?.attendance_status;
    return st === 'going' || st === 'late' || st === 'sub';
}

function getFilteredPoolMembers(pool, board = state.data?.activeBoard) {
    const q = (state.poolSearch || '').trim().toLowerCase();
    return (pool || []).filter(m => {
        if (!isEligibleForPoolDrawer(m, board)) return false;
        if (state.poolFilterRole !== 'ALL' && m.class_role !== state.poolFilterRole) return false;
        if (state.poolFilterStatus === 'UNASSIGNED' && m.isAssigned) return false;
        if (q) {
            const hay = `${m.ign || ''} ${m.ingame_name || ''} ${m.class_name || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
}

function buildPoolDrawerChipsHtml(filteredPool, board = state.data?.activeBoard) {
    const isActive = Boolean(board?.isPoolSessionActive);
    return filteredPool.map(m => {
        const pal = getClassPalette(m.class_code);
        const statusBadge = isActive && m.attendance_status === 'sub'
            ? `<span class="text-[9px] px-1 py-0.2 rounded bg-sky-600 text-white font-extrabold leading-tight">Dự bị</span>`
            : (isActive && m.attendance_status === 'late'
                ? `<span class="text-[9px] px-1 py-0.2 rounded bg-amber-500 text-white font-extrabold leading-tight">Trễ</span>`
                : '');
        return `
            <div draggable="true"
                 data-drag-type="pool-member"
                 data-member-id="${m.id}"
                 style="background:${pal.bg}; color:${pal.text}; border-color:${pal.border}"
                 class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs font-bold cursor-grab active:cursor-grabbing select-none ${m.isAssigned ? 'opacity-35' : 'shadow-2xs'}">
                <img src="${escapeHtml(m.class_icon_url)}" class="w-3.5 h-3.5 object-contain">
                <span>${escapeHtml(m.ign)}</span>
                ${statusBadge}
                ${!m.isAssigned ? `<button onclick="quickAssignMember(${m.id})" class="ml-0.5 hover:bg-black/10 px-1 rounded font-extrabold cursor-pointer">+</button>` : ''}
            </div>
        `;
    }).join('') || `<span class="text-xs text-slate-400">${(state.poolSearch || '').trim() ? 'Không tìm thấy thành viên nào khớp từ khóa.' : (isActive ? 'Tất cả thành viên đã đăng ký &amp; dự bị đều đã được xếp vào tổ.' : 'Toàn bộ thành viên đều đã được xếp vào tổ.')}</span>`;
}

function updatePoolDrawerOnly() {
    const activeBoard = state.data?.activeBoard;
    if (!activeBoard) return;
    const filteredPool = getFilteredPoolMembers(activeBoard.pool || [], activeBoard);
    const cntEl = document.getElementById('pool-drawer-count');
    const listEl = document.getElementById('pool-drawer-list');
    if (cntEl) cntEl.textContent = String(filteredPool.length);
    if (listEl) listEl.innerHTML = buildPoolDrawerChipsHtml(filteredPool, activeBoard);
}

function buildMembersTableRowsHtml() {
    const { members } = state.data;
    const roleFilter = state.memberFilterRole || 'ALL';
    const q = (state.memberSearch || '').trim().toLowerCase();

    const filtered = members
        .filter(m => {
            if (state.memberFilterClassId !== 'ALL' && Number(m.class_id) !== Number(state.memberFilterClassId)) return false;
            if (roleFilter === 'LEAD' && getGuildRoleRank(m) !== 0) return false;
            if (roleFilter === 'OFFICER' && getGuildRoleRank(m) !== 1) return false;
            if (roleFilter === 'MEMBER' && getGuildRoleRank(m) !== 2) return false;
            if (q) {
                const hay = `${m.ingame_name || ''} ${m.ign || ''} ${m.discord_username || ''} ${m.discord_id || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        })
        .sort((a, b) =>
            (getGuildRoleRank(a) - getGuildRoleRank(b)) ||
            String(a.ingame_name || a.ign).localeCompare(String(b.ingame_name || b.ign), 'vi')
        );

    if (filtered.length === 0) {
        return `<tr><td colspan="7" class="py-8 text-center text-xs text-slate-400">Không tìm thấy thành viên nào phù hợp.</td></tr>`;
    }

    return filtered.map((m, idx) => {
        const pal = getClassPalette(m.class_code);
        const rank = getGuildRoleRank(m);
        const curRole = rank === 0 ? 'Đương Gia' : rank === 1 ? 'Cán Bộ' : 'Thành Viên';
        const rowBg = rank === 0 ? 'bg-amber-50/50 hover:bg-amber-50' : rank === 1 ? 'bg-blue-50/30 hover:bg-blue-50/60' : 'hover:bg-slate-50';
        const roleSelectStyle = rank === 0
            ? 'bg-amber-100 text-amber-900 border-amber-300 font-extrabold'
            : rank === 1
                ? 'bg-blue-100 text-blue-900 border-blue-300 font-bold'
                : 'bg-slate-100 text-slate-700 border-slate-200 font-semibold';

        return `
            <tr class="border-b border-slate-100 ${rowBg}">
                <td class="py-2 px-3 font-mono text-xs text-slate-400">${idx + 1}</td>
                <td class="py-2 px-3 font-bold text-xs">
                    <div class="flex items-center gap-2">
                        <span class="w-5 h-5 rounded flex items-center justify-center shrink-0" style="background:${pal.iconBg}">
                            <img src="${escapeHtml(m.class_icon_url)}" class="w-3.5 h-3.5 object-contain">
                        </span>
                        <span class="text-slate-900">${rank === 0 ? '👑 ' : rank === 1 ? '⭐ ' : ''}${escapeHtml(m.ingame_name || m.ign)}</span>
                    </div>
                </td>
                <td class="py-2 px-3">
                    <select onchange="quickUpdateMemberGuildRole(${m.id}, this.value)"
                            class="rounded-lg border px-2 py-1 text-[11px] cursor-pointer focus:outline-none ${roleSelectStyle}">
                        <option value="Đương Gia" ${curRole === 'Đương Gia' ? 'selected' : ''}>👑 Đương Gia</option>
                        <option value="Cán Bộ" ${curRole === 'Cán Bộ' ? 'selected' : ''}>⭐ Cán Bộ</option>
                        <option value="Thành Viên" ${curRole === 'Thành Viên' ? 'selected' : ''}>⚔️ Thành Viên</option>
                    </select>
                </td>
                <td class="py-2 px-3">
                    <span class="text-[11px] font-bold px-2 py-0.5 rounded border" style="background:${pal.bg}; color:${pal.text}; border-color:${pal.border}">
                        ${escapeHtml(m.class_name)}
                    </span>
                </td>
                <td class="py-2 px-3 text-xs font-medium text-slate-600">${escapeHtml(m.default_combo || '-')}</td>
                <td class="py-2 px-3 text-xs">
                    ${m.discord_id && !String(m.discord_id).startsWith('1000000000000000')
                ? `<div class="font-mono text-[11px] text-emerald-700 font-bold">${escapeHtml(m.discord_id)}</div><div class="text-[10px] text-slate-400">${escapeHtml(m.discord_username || 'Đã gắn ID')}</div>`
                : `<span class="text-[11px] text-amber-600 font-semibold">Chưa gắn ID Discord</span>`}
                </td>
                <td class="py-2 px-3 text-right space-x-2.5 whitespace-nowrap">
                    <button onclick="openBindIngameModal(${m.id})" class="text-xs font-bold text-indigo-600 hover:underline cursor-pointer">🔗 Gắn ID</button>
                    <button onclick="openEditMemberModal(${m.id})" class="text-xs font-bold text-blue-600 hover:underline cursor-pointer">Sửa</button>
                    <button onclick="deleteMember(${m.id})" class="text-xs font-bold text-rose-600 hover:underline cursor-pointer">Xóa</button>
                </td>
            </tr>
        `;
    }).join('');
}

function updateMembersTableOnly() {
    const tbody = document.getElementById('members-table-body');
    if (tbody) {
        tbody.innerHTML = buildMembersTableRowsHtml();
    } else {
        renderMembersTab();
    }
}

function renderMembersTab() {
    const { members, classes } = state.data;
    const roleFilter = state.memberFilterRole || 'ALL';

    const leadCount = members.filter(m => getGuildRoleRank(m) === 0).length;
    const officerCount = members.filter(m => getGuildRoleRank(m) === 1).length;
    const regularCount = members.filter(m => getGuildRoleRank(m) === 2).length;

    const classFilterOpts = `<option value="ALL">Tất cả hệ phái (${members.length})</option>` + classes.map(c =>
        `<option value="${c.id}" ${String(state.memberFilterClassId) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.role)})</option>`
    ).join('');

    const rowsHtml = buildMembersTableRowsHtml();

    const el = document.getElementById('tab-members');
    el.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-4">
            <div>
                <h1 class="text-lg font-extrabold text-slate-900">Thành Viên &amp; Vai Trò Bang (${members.length})</h1>
                <p class="text-xs text-slate-500">Sắp xếp từ <strong>👑 Đương Gia (${leadCount})</strong> → <strong>⭐ Cán Bộ (${officerCount})</strong> → <strong>⚔️ Thành Viên (${regularCount})</strong></p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <button onclick="openBindIngameModal(null)" class="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs px-3.5 py-2 rounded-lg cursor-pointer">
                    🔗 Gắn Tên Ingame ↔ ID Discord
                </button>
                <button onclick="syncDiscordMembers()" class="bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs px-3.5 py-2 rounded-lg cursor-pointer">
                    Đồng Bộ Từ Discord
                </button>
                <button onclick="openQuickCleanupModal()" class="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs px-3.5 py-2 rounded-lg cursor-pointer">
                    🗑️ Xóa Nhanh
                </button>
                <button onclick="openEditMemberModal(null)" class="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-4 py-2 rounded-lg cursor-pointer">
                    + Thêm Thành Viên
                </button>
            </div>
        </div>

        <div class="bg-white rounded-xl border border-slate-200 p-4 space-y-3 shadow-2xs">
            <div class="flex flex-wrap items-center justify-between gap-3">
                <input type="text"
                       id="members-search-input"
                       value="${escapeHtml(state.memberSearch)}"
                       oninput="state.memberSearch = this.value; updateMembersTableOnly()"
                       placeholder="Tìm tên nhân vật..."
                       class="w-full sm:w-72 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:border-indigo-500">
                <div class="flex flex-wrap items-center gap-2">
                    <select onchange="state.memberFilterRole = this.value; updateMembersTableOnly()" class="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold">
                        <option value="ALL" ${roleFilter === 'ALL' ? 'selected' : ''}>Tất cả vai trò (${members.length})</option>
                        <option value="LEAD" ${roleFilter === 'LEAD' ? 'selected' : ''}>👑 Đương Gia (${leadCount})</option>
                        <option value="OFFICER" ${roleFilter === 'OFFICER' ? 'selected' : ''}>⭐ Cán Bộ (${officerCount})</option>
                        <option value="MEMBER" ${roleFilter === 'MEMBER' ? 'selected' : ''}>⚔️ Thành Viên (${regularCount})</option>
                    </select>
                    <select onchange="state.memberFilterClassId = this.value; updateMembersTableOnly()" class="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold">
                        ${classFilterOpts}
                    </select>
                </div>
            </div>

            <div class="overflow-x-auto rounded-lg border border-slate-200">
                <table class="w-full text-left border-collapse">
                    <thead class="bg-slate-50 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                            <th class="py-2.5 px-3 w-10">#</th>
                            <th class="py-2.5 px-3">Tên Ingame</th>
                            <th class="py-2.5 px-3">Vai Trò Bang</th>
                            <th class="py-2.5 px-3">Hệ Phái</th>
                            <th class="py-2.5 px-3">Combo Kỹ Năng / Nhiệm Vụ Mặc Định</th>
                            <th class="py-2.5 px-3">ID Discord</th>
                            <th class="py-2.5 px-3 text-right">Thao Tác</th>
                        </tr>
                    </thead>
                    <tbody id="members-table-body">
                        ${rowsHtml}
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

function openEditMemberModal(memberId) {
    const { members, classes } = state.data;
    const m = memberId ? members.find(x => x.id === memberId) : null;
    const clsOpts = classes.map(c => `<option value="${c.id}" ${m && m.class_id === c.id ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.role)})</option>`).join('');
    const curRole = m ? (getGuildRoleRank(m) === 0 ? 'Đương Gia' : getGuildRoleRank(m) === 1 ? 'Cán Bộ' : 'Thành Viên') : 'Thành Viên';

    openModal(`
        <form onsubmit="submitMemberForm(event, ${memberId || 'null'})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold">${m ? 'Sửa Thành Viên & Vai Trò' : '+ Thêm Thành Viên Mới'}</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold">✕</button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Tên Ingame *</label>
                    <input id="mem-ign" type="text" required value="${escapeHtml(m?.ingame_name || m?.ign || '')}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Vai Trò Bang</label>
                    <select id="mem-guild-role" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold">
                        <option value="Đương Gia" ${curRole === 'Đương Gia' ? 'selected' : ''}>👑 Đương Gia</option>
                        <option value="Cán Bộ" ${curRole === 'Cán Bộ' ? 'selected' : ''}>⭐ Cán Bộ</option>
                        <option value="Thành Viên" ${curRole === 'Thành Viên' ? 'selected' : ''}>⚔️ Thành Viên</option>
                    </select>
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Hệ Phái</label>
                    <select id="mem-class" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">${clsOpts}</select>
                </div>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Combo Kỹ Năng / Nhiệm Vụ Mặc Định</label>
                <input id="mem-combo" type="text" list="combo-presets-list" value="${escapeHtml(m?.default_combo || '')}" placeholder="VD: TC - Thủy - Dây - Bình, Kiếm Phá / VKQ..." class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Discord User ID</label>
                    <input id="mem-discord-id" type="text" value="${escapeHtml(m?.discord_id || '')}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Discord Username</label>
                    <input id="mem-discord-name" type="text" value="${escapeHtml(m?.discord_username || '')}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
                </div>
            </div>
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">Lưu</button>
            </div>
        </form>
    `, 'max-w-lg');
}

async function submitMemberForm(e, memberId) {
    e.preventDefault();
    const ignVal = document.getElementById('mem-ign').value.trim();
    const payload = {
        ign: ignVal,
        ingame_name: ignVal,
        role_in_guild: document.getElementById('mem-guild-role')?.value || 'Thành Viên',
        class_id: Number(document.getElementById('mem-class').value),
        default_combo: document.getElementById('mem-combo').value.trim(),
        discord_id: document.getElementById('mem-discord-id').value.trim(),
        discord_username: document.getElementById('mem-discord-name').value.trim()
    };

    if (memberId) {
        await apiFetch(`/api/members/${memberId}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
        await apiFetch('/api/members', { method: 'POST', body: JSON.stringify(payload) });
    }
    closeModal();
    await loadBootstrap(true);
    showToast('Đã lưu thành viên!');
}

async function deleteMember(memberId) {
    if (!confirm('Xóa thành viên này?')) return;
    await apiFetch(`/api/members/${memberId}`, { method: 'DELETE' });
    await loadBootstrap(true);
    showToast('Đã xóa thành viên.');
}

function openQuickCleanupModal() {
    const members = state.data.members || [];
    const unlinked = members.filter(m => !m.discord_id || String(m.discord_id).startsWith('1000000000000000')).length;
    const filteredCount = members.filter(m => {
        if (state.memberFilterClassId !== 'ALL' && Number(m.class_id) !== Number(state.memberFilterClassId)) return false;
        if (state.memberSearch && !m.ign.toLowerCase().includes(state.memberSearch.toLowerCase())) return false;
        return true;
    }).length;

    openModal(`
        <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                    <h3 class="text-base font-extrabold text-slate-900">🗑️ Xóa Nhanh Dữ Liệu</h3>
                    <p class="text-xs text-slate-500 mt-0.5">Chọn một cách xóa. Thao tác này không thể hoàn tác.</p>
                </div>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold cursor-pointer">✕</button>
            </div>
            <div class="space-y-2">
                <button onclick="bulkDeleteMembers('all')" class="w-full text-left px-4 py-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 cursor-pointer">
                    <div class="text-sm font-extrabold text-rose-700">Xóa TẤT CẢ thành viên (${members.length})</div>
                    <div class="text-[11px] text-rose-600/80">Xóa sạch dữ liệu mẫu để nhập lại / đồng bộ từ Discord từ đầu.</div>
                </button>
                <button onclick="bulkDeleteMembers('unlinked')" class="w-full text-left px-4 py-3 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 cursor-pointer">
                    <div class="text-sm font-extrabold text-amber-800">Xóa người chưa liên kết Discord (${unlinked})</div>
                    <div class="text-[11px] text-amber-700/80">Giữ lại những người đã đồng bộ ID Discord thật.</div>
                </button>
                <button onclick="bulkDeleteMembers('ids')" class="w-full text-left px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer">
                    <div class="text-sm font-extrabold text-slate-800">Xóa danh sách đang lọc/tìm kiếm (${filteredCount})</div>
                    <div class="text-[11px] text-slate-500">Ví dụ lọc theo 1 hệ phái rồi xóa cả nhóm đó.</div>
                </button>
                <button onclick="clearCurrentLineupBoard()" class="w-full text-left px-4 py-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
                    <div class="text-sm font-extrabold text-slate-800">Dọn sạch bảng đội hình hiện tại</div>
                    <div class="text-[11px] text-slate-500">Bỏ toàn bộ người khỏi 10 tổ của bảng đang mở (không xóa thành viên).</div>
                </button>
            </div>
        </div>
    `, 'max-w-md');
}

async function bulkDeleteMembers(mode) {
    const labels = { all: 'TẤT CẢ thành viên', unlinked: 'các thành viên chưa liên kết Discord', ids: 'danh sách thành viên đang lọc' };
    if (!confirm('Bạn chắc chắn muốn xóa ' + labels[mode] + '? Không thể hoàn tác!')) return;
    let ids;
    if (mode === 'ids') {
        ids = (state.data.members || []).filter(m => {
            if (state.memberFilterClassId !== 'ALL' && Number(m.class_id) !== Number(state.memberFilterClassId)) return false;
            if (state.memberSearch && !m.ign.toLowerCase().includes(state.memberSearch.toLowerCase())) return false;
            return true;
        }).map(m => m.id);
    }
    try {
        const res = await apiFetch('/api/members/bulk-delete', { method: 'POST', body: JSON.stringify({ mode, ids }) });
        closeModal();
        await loadBootstrap(true);
        showToast(res.message || 'Đã xóa!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function clearCurrentLineupBoard() {
    if (!confirm('Dọn sạch toàn bộ người trong bảng đội hình hiện tại?')) return;
    try {
        const b = state.data.activeBoard;
        await apiFetch('/api/lineup/' + b.presetId + '/clear-all', { method: 'POST' });
        closeModal();
        await loadBootstrap(true);
        showToast('Đã dọn sạch bảng đội hình!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function syncDiscordMembers(scope = 'role') {
    const scopeLabel = scope === 'all' ? 'toàn bộ Server Discord' : 'Role cấu hình trên Discord';
    openModal(`
        <div class="space-y-4">
            <div class="flex items-center justify-between gap-2">
                <h3 class="text-lg font-extrabold text-slate-900">🔄 Đồng Bộ Chọn Lọc Từ Discord</h3>
                <button onclick="closeModal()" class="text-slate-400 hover:text-slate-700 text-lg font-bold cursor-pointer">✕</button>
            </div>
            <div class="py-10 text-center space-y-3">
                <div class="inline-block w-8 h-8 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
                <div class="text-sm font-bold text-slate-700">Đang quét danh sách từ ${escapeHtml(scopeLabel)}...</div>
                <div class="text-xs text-slate-500">Chế độ xem trước — danh sách thành viên hiện tại của bạn sẽ được giữ nguyên 100%.</div>
            </div>
        </div>
    `, 'max-w-4xl');

    try {
        const res = await apiFetch('/api/bot/sync-members/preview?scope=' + encodeURIComponent(scope));
        state.discordSync = {
            preview: res,
            scope: res.scope || scope,
            activeTab: (res.newCandidates.length === 0 && res.linkCandidates.length > 0) ? 'link' : 'new',
            search: '',
            classFilter: 'all',
            selectedNewIds: new Set(),
            selectedLinkIds: new Set(),
            overrides: {}
        };
        renderSelectiveDiscordSyncModal();
    } catch (err) {
        closeModal();
        showToast(err.message, 'error');
    }
}

function getFilteredSyncNewCandidates() {
    const ds = state.discordSync;
    if (!ds || !ds.preview) return [];
    const q = (ds.search || '').trim().toLowerCase();
    const clsFilter = ds.classFilter || 'all';
    return (ds.preview.newCandidates || []).filter(c => {
        const ov = ds.overrides[c.discord_id] || {};
        const ign = (ov.ign !== undefined ? ov.ign : c.suggested_ign) || '';
        const classId = Number(ov.class_id || c.class_id);
        if (clsFilter !== 'all' && classId !== Number(clsFilter)) return false;
        if (q) {
            const hay = `${ign} ${c.display_name || ''} ${c.discord_username || ''} ${c.discord_id || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });
}

function getFilteredSyncLinkCandidates() {
    const ds = state.discordSync;
    if (!ds || !ds.preview) return [];
    const q = (ds.search || '').trim().toLowerCase();
    return (ds.preview.linkCandidates || []).filter(c => {
        if (!q) return true;
        const hay = `${c.existing_ign || ''} ${c.display_name || ''} ${c.discord_username || ''} ${c.discord_id || ''}`.toLowerCase();
        return hay.includes(q);
    });
}

function renderSelectiveDiscordSyncModal() {
    const ds = state.discordSync;
    if (!ds || !ds.preview) return;
    const p = ds.preview;
    const classes = state.data.classes || [];
    const newCount = (p.newCandidates || []).length;
    const linkCount = (p.linkCandidates || []).length;

    const scopeToggleHtml = p.hasConfiguredRoleFilter ? `
        <div class="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-bold">
            <button type="button" onclick="syncDiscordMembers('role')"
                class="px-2.5 py-1 rounded-md cursor-pointer transition ${ds.scope === 'role' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}">
                Role cấu hình (${escapeHtml(p.configuredRoleLabel)})
            </button>
            <button type="button" onclick="syncDiscordMembers('all')"
                class="px-2.5 py-1 rounded-md cursor-pointer transition ${ds.scope === 'all' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'}">
                Toàn bộ Server
            </button>
        </div>
    ` : '';

    openModal(`
        <div class="space-y-4">
            <div class="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 class="text-lg font-extrabold text-slate-900">🔄 Đồng Bộ Chọn Lọc Từ Discord</h3>
                    <p class="text-xs text-slate-500 mt-0.5">
                        Server <strong class="text-slate-700">${escapeHtml(p.guildName)}</strong> · Bộ lọc: <strong class="text-indigo-700">${escapeHtml(p.filterLabel)}</strong>.
                        Danh sách hiện tại (<strong class="text-emerald-700">${p.existingTotalCount}</strong> người) được <strong>giữ nguyên 100%</strong> — chỉ thêm người bạn tích chọn.
                    </p>
                </div>
                <div class="flex items-center gap-2">
                    ${scopeToggleHtml}
                    <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-slate-700 text-lg font-bold px-1 cursor-pointer">✕</button>
                </div>
            </div>

            <!-- Tabs & Summary Pills -->
            <div class="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
                <button type="button" id="sync-tab-btn-new" onclick="switchDiscordSyncTab('new')"
                    class="px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${ds.activeTab === 'new' ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}">
                    ✨ Người mới chưa có (${newCount})
                </button>
                <button type="button" id="sync-tab-btn-link" onclick="switchDiscordSyncTab('link')"
                    class="px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${ds.activeTab === 'link' ? 'bg-amber-600 text-white border-amber-600 shadow-sm' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}">
                    🔗 Có thể ghép ID cũ (${linkCount})
                </button>
                <span class="ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold">
                    ✓ Đã có trong bang (giữ nguyên): ${p.alreadySyncedCount}
                </span>
            </div>

            <!-- Search & Bulk Select Controls -->
            <div class="flex flex-wrap items-center gap-2">
                <input type="text" id="sync-search-input" value="${escapeHtml(ds.search)}"
                    oninput="onDiscordSyncSearchInput(this.value)"
                    placeholder="Tìm tên nhân vật, tên Discord, hoặc ID..."
                    class="flex-1 min-w-[200px] border border-slate-300 rounded-lg px-3 py-1.5 text-xs focus:outline-none focus:border-indigo-500">
                <select id="sync-class-filter" onchange="onDiscordSyncClassFilter(this.value)"
                    class="${ds.activeTab === 'new' ? '' : 'hidden '}border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-semibold bg-white">
                    <option value="all">Tất cả hệ phái</option>
                    ${classes.map(c => `<option value="${c.id}" ${String(ds.classFilter) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
                </select>
                <button type="button" onclick="selectVisibleDiscordSyncItems(true)"
                    class="px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold cursor-pointer">
                    Chọn đang hiện
                </button>
                <button type="button" onclick="selectVisibleDiscordSyncItems(false)"
                    class="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold cursor-pointer">
                    Bỏ chọn hết
                </button>
            </div>

            <!-- Candidate List -->
            <div id="sync-candidate-list" class="max-h-[48vh] overflow-y-auto space-y-2 pr-1"></div>

            <!-- Footer -->
            <div id="sync-footer-bar" class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200"></div>
        </div>
    `, 'max-w-4xl');

    renderDiscordSyncCandidateList();
    renderDiscordSyncFooter();
}

function switchDiscordSyncTab(tab) {
    if (!state.discordSync) return;
    state.discordSync.activeTab = tab;
    const btnNew = document.getElementById('sync-tab-btn-new');
    const btnLink = document.getElementById('sync-tab-btn-link');
    const clsSel = document.getElementById('sync-class-filter');
    if (btnNew) {
        btnNew.className = `px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${tab === 'new' ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`;
    }
    if (btnLink) {
        btnLink.className = `px-3 py-1.5 rounded-lg text-xs font-extrabold border cursor-pointer transition ${tab === 'link' ? 'bg-amber-600 text-white border-amber-600 shadow-sm' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`;
    }
    if (clsSel) {
        clsSel.classList.toggle('hidden', tab !== 'new');
    }
    renderDiscordSyncCandidateList();
}

function onDiscordSyncSearchInput(val) {
    if (!state.discordSync) return;
    state.discordSync.search = val || '';
    renderDiscordSyncCandidateList();
}

function onDiscordSyncClassFilter(val) {
    if (!state.discordSync) return;
    state.discordSync.classFilter = val || 'all';
    renderDiscordSyncCandidateList();
}

function toggleDiscordSyncNewCandidate(discordId, checked) {
    if (!state.discordSync) return;
    if (checked) state.discordSync.selectedNewIds.add(discordId);
    else state.discordSync.selectedNewIds.delete(discordId);
    const row = document.getElementById('sync-row-new-' + discordId);
    if (row) {
        row.classList.toggle('bg-indigo-50/70', checked);
        row.classList.toggle('border-indigo-300', checked);
        row.classList.toggle('bg-white', !checked);
        row.classList.toggle('border-slate-200', !checked);
    }
    renderDiscordSyncFooter();
}

function toggleDiscordSyncLinkCandidate(memberId, checked) {
    if (!state.discordSync) return;
    const idNum = Number(memberId);
    if (checked) state.discordSync.selectedLinkIds.add(idNum);
    else state.discordSync.selectedLinkIds.delete(idNum);
    const row = document.getElementById('sync-row-link-' + idNum);
    if (row) {
        row.classList.toggle('bg-amber-50/70', checked);
        row.classList.toggle('border-amber-300', checked);
        row.classList.toggle('bg-white', !checked);
        row.classList.toggle('border-slate-200', !checked);
    }
    renderDiscordSyncFooter();
}

function updateDiscordSyncOverride(discordId, field, value) {
    if (!state.discordSync) return;
    if (!state.discordSync.overrides[discordId]) {
        state.discordSync.overrides[discordId] = {};
    }
    state.discordSync.overrides[discordId][field] = value;
}

function selectVisibleDiscordSyncItems(selectAll) {
    const ds = state.discordSync;
    if (!ds) return;
    if (ds.activeTab === 'new') {
        if (!selectAll) {
            ds.selectedNewIds.clear();
        } else {
            for (const c of getFilteredSyncNewCandidates()) {
                ds.selectedNewIds.add(c.discord_id);
            }
        }
    } else {
        if (!selectAll) {
            ds.selectedLinkIds.clear();
        } else {
            for (const c of getFilteredSyncLinkCandidates()) {
                ds.selectedLinkIds.add(Number(c.member_id));
            }
        }
    }
    renderDiscordSyncCandidateList();
    renderDiscordSyncFooter();
}

function renderDiscordSyncCandidateList() {
    const container = document.getElementById('sync-candidate-list');
    const ds = state.discordSync;
    if (!container || !ds) return;

    const classes = state.data.classes || [];

    if (ds.activeTab === 'new') {
        const list = getFilteredSyncNewCandidates();
        if (list.length === 0) {
            container.innerHTML = `
                <div class="py-10 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50 text-slate-500 text-xs">
                    ${(ds.preview.newCandidates || []).length === 0
                        ? '🎉 Tất cả thành viên trong bộ lọc Discord này đều đã có trong danh sách bang!'
                        : 'Không tìm thấy thành viên nào khớp từ khóa lọc.'}
                </div>`;
            return;
        }

        container.innerHTML = list.map(c => {
            const checked = ds.selectedNewIds.has(c.discord_id);
            const ov = ds.overrides[c.discord_id] || {};
            const currentIgn = ov.ign !== undefined ? ov.ign : c.suggested_ign;
            const currentClassId = Number(ov.class_id || c.class_id);
            const roleHint = c.detected_from_role
                ? '<span class="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">Auto phái</span>'
                : '<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 font-semibold">Chưa có role phái</span>';

            return `
            <div id="sync-row-new-${escapeHtml(c.discord_id)}"
                class="flex flex-wrap sm:flex-nowrap items-center gap-2.5 p-2.5 rounded-xl border transition ${checked ? 'bg-indigo-50/70 border-indigo-300' : 'bg-white border-slate-200 hover:border-slate-300'}">
                <input type="checkbox" ${checked ? 'checked' : ''}
                    onchange="toggleDiscordSyncNewCandidate('${escapeHtml(c.discord_id)}', this.checked)"
                    class="w-4 h-4 rounded accent-indigo-600 cursor-pointer shrink-0">
                <img src="${escapeHtml(c.avatar_url || '/images/guild-logo.png')}" onerror="this.src='/images/guild-logo.png'"
                    class="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0">
                <div class="min-w-[140px] flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="text-xs font-extrabold text-slate-800 truncate">${escapeHtml(c.display_name)}</span>
                        ${roleHint}
                    </div>
                    <div class="text-[11px] text-slate-500 font-mono truncate">@${escapeHtml(c.discord_username)} · ${escapeHtml(c.discord_id)}</div>
                </div>
                <div class="flex items-center gap-2 w-full sm:w-auto">
                    <input type="text" value="${escapeHtml(currentIgn)}"
                        oninput="updateDiscordSyncOverride('${escapeHtml(c.discord_id)}', 'ign', this.value)"
                        placeholder="Tên Ingame..."
                        title="Chỉnh sửa Tên Ingame trước khi thêm"
                        class="flex-1 sm:w-36 border border-slate-300 bg-white rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:outline-none focus:border-indigo-500">
                    <select onchange="updateDiscordSyncOverride('${escapeHtml(c.discord_id)}', 'class_id', Number(this.value))"
                        title="Chọn Hệ Phái trước khi thêm"
                        class="w-32 border border-slate-300 bg-white rounded-lg px-2 py-1.5 text-xs font-bold text-slate-700 focus:outline-none focus:border-indigo-500">
                        ${classes.map(cls => `<option value="${cls.id}" ${cls.id === currentClassId ? 'selected' : ''}>${escapeHtml(cls.name)}</option>`).join('')}
                    </select>
                </div>
            </div>`;
        }).join('');
    } else {
        const list = getFilteredSyncLinkCandidates();
        if (list.length === 0) {
            container.innerHTML = `
                <div class="py-10 text-center rounded-xl border border-dashed border-slate-200 bg-slate-50 text-slate-500 text-xs">
                    Không có thành viên cũ chưa gắn ID Discord nào trùng tên với thành viên Discord đang quét.
                </div>`;
            return;
        }

        container.innerHTML = `
            <div class="rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold px-3 py-2 mb-2">
                💡 Chỉ gắn <strong>ID Discord</strong> vào thành viên đã có sẵn trong danh sách — giữ nguyên 100% Tên Ingame, Hệ phái, Vai trò &amp; Combo hiện tại.
            </div>
        ` + list.map(c => {
            const checked = ds.selectedLinkIds.has(Number(c.member_id));
            return `
            <label id="sync-row-link-${c.member_id}"
                class="flex flex-wrap sm:flex-nowrap items-center gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${checked ? 'bg-amber-50/70 border-amber-300' : 'bg-white border-slate-200 hover:border-slate-300'}">
                <input type="checkbox" ${checked ? 'checked' : ''}
                    onchange="toggleDiscordSyncLinkCandidate(${c.member_id}, this.checked)"
                    class="w-4 h-4 rounded accent-amber-600 cursor-pointer shrink-0">
                <div class="flex items-center gap-2 min-w-[160px] flex-1">
                    ${c.existing_class_icon_url ? `<img src="${escapeHtml(c.existing_class_icon_url)}" class="w-5 h-5 object-contain shrink-0">` : ''}
                    <div>
                        <div class="text-xs font-extrabold text-slate-800">${escapeHtml(c.existing_ign)}</div>
                        <div class="text-[11px] text-slate-500">${escapeHtml(c.existing_class_name)} · ${escapeHtml(c.existing_role_in_guild)}</div>
                    </div>
                </div>
                <span class="text-xs font-extrabold text-amber-600">⇄</span>
                <div class="flex items-center gap-2 min-w-[180px] flex-1">
                    <img src="${escapeHtml(c.avatar_url || '/images/guild-logo.png')}" onerror="this.src='/images/guild-logo.png'"
                        class="w-7 h-7 rounded-full object-cover border border-slate-200 shrink-0">
                    <div class="min-w-0">
                        <div class="text-xs font-bold text-slate-800 truncate">${escapeHtml(c.display_name)}</div>
                        <div class="text-[11px] text-slate-500 font-mono truncate">@${escapeHtml(c.discord_username)} · ${escapeHtml(c.discord_id)}</div>
                    </div>
                </div>
            </label>`;
        }).join('');
    }
}

function renderDiscordSyncFooter() {
    const footer = document.getElementById('sync-footer-bar');
    const ds = state.discordSync;
    if (!footer || !ds) return;
    const newSelected = ds.selectedNewIds.size;
    const linkSelected = ds.selectedLinkIds.size;
    const totalSelected = newSelected + linkSelected;

    const summaryParts = [];
    if (newSelected > 0) summaryParts.push(`<strong class="text-indigo-700">${newSelected}</strong> người mới`);
    if (linkSelected > 0) summaryParts.push(`<strong class="text-amber-700">${linkSelected}</strong> ghép ID`);

    footer.innerHTML = `
        <div class="text-xs text-slate-600">
            ${totalSelected > 0
                ? `Đã chọn: ${summaryParts.join(' + ')}`
                : 'Tích chọn những người bạn muốn thêm vào danh sách bang.'}
        </div>
        <div class="flex items-center gap-2">
            <button type="button" onclick="closeModal()"
                class="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer">
                Hủy
            </button>
            <button type="button" id="sync-import-submit-btn" onclick="submitSelectiveDiscordSync()" ${totalSelected === 0 ? 'disabled' : ''}
                class="px-4 py-2 rounded-lg text-xs font-extrabold text-white transition ${totalSelected === 0 ? 'bg-slate-300 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700 cursor-pointer shadow-sm'}">
                ➕ Đồng Bộ (${totalSelected}) Người Đã Chọn
            </button>
        </div>
    `;
}

async function submitSelectiveDiscordSync() {
    const ds = state.discordSync;
    if (!ds || !ds.preview) return;

    const membersToAdd = [];
    for (const c of (ds.preview.newCandidates || [])) {
        if (!ds.selectedNewIds.has(c.discord_id)) continue;
        const ov = ds.overrides[c.discord_id] || {};
        const ign = String(ov.ign !== undefined ? ov.ign : c.suggested_ign).trim();
        const class_id = Number(ov.class_id || c.class_id);
        if (!ign) {
            showToast(`Vui lòng nhập Tên Ingame cho @${c.discord_username}`, 'error');
            return;
        }
        membersToAdd.push({
            discord_id: c.discord_id,
            discord_username: c.discord_username,
            ign,
            class_id
        });
    }

    const linksToApply = [];
    for (const c of (ds.preview.linkCandidates || [])) {
        if (!ds.selectedLinkIds.has(Number(c.member_id))) continue;
        linksToApply.push({
            member_id: c.member_id,
            discord_id: c.discord_id,
            discord_username: c.discord_username
        });
    }

    if (membersToAdd.length === 0 && linksToApply.length === 0) {
        showToast('Vui lòng chọn ít nhất 1 thành viên để đồng bộ.', 'error');
        return;
    }

    const btn = document.getElementById('sync-import-submit-btn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang đồng bộ...';
    }

    try {
        const res = await apiFetch('/api/bot/sync-members/import', {
            method: 'POST',
            body: JSON.stringify({ members: membersToAdd, links: linksToApply })
        });
        closeModal();
        showToast(res.message);
        await loadBootstrap(true);
    } catch (err) {
        showToast(err.message, 'error');
        renderDiscordSyncFooter();
    }
}

// ======================== 4. ANALYTICS VIEW ========================

function currentMonthStr() {
    const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    return now.toISOString().slice(0, 7);
}

async function changeReportMonth(value) {
    state.reportMonth = value || currentMonthStr();
    await renderAnalyticsTab();
}

function shiftReportMonth(delta) {
    const [y, m] = (state.reportMonth || currentMonthStr()).split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    changeReportMonth(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'));
}

async function renderAnalyticsTab() {
    const { activeBoard } = state.data;
    const month = state.reportMonth || currentMonthStr();
    state.reportMonth = month;
    const [yy, mm] = month.split('-');

    let report;
    try {
        report = await apiFetch('/api/analytics/monthly?month=' + encodeURIComponent(month));
    } catch (err) {
        showToast(err.message, 'error');
        return;
    }

    const rowsHtml = report.rows.map((r, idx) => {
        const pal = getClassPalette(r.class_code);
        const rateColor = r.rate >= 80 ? 'text-emerald-600' : r.rate >= 50 ? 'text-amber-600' : 'text-rose-600';
        const barColor = r.rate >= 80 ? 'bg-emerald-500' : r.rate >= 50 ? 'bg-amber-400' : 'bg-rose-400';
        return `
        <tr class="border-b border-slate-100 hover:bg-slate-50">
            <td class="py-2.5 px-3 font-mono text-xs text-slate-400">#${idx + 1}</td>
            <td class="py-2.5 px-3 text-xs font-bold">
                <div class="flex items-center gap-2">
                    <span class="w-5 h-5 rounded flex items-center justify-center shrink-0" style="background:${pal.iconBg}">
                        <img src="${escapeHtml(r.class_icon_url)}" class="w-3.5 h-3.5 object-contain">
                    </span>
                    <span>${escapeHtml(r.ingame_name || r.ign)}</span>
                </div>
            </td>
            <td class="py-2.5 px-3 text-xs text-slate-500">${escapeHtml(r.class_name)}</td>
            <td class="py-2.5 px-3 text-center font-mono text-xs font-bold text-indigo-600">${r.scrim_joined}<span class="text-slate-400 font-medium">/${r.scrim_total}</span></td>
            <td class="py-2.5 px-3 text-center font-mono text-xs font-bold text-amber-600">${r.war_joined}<span class="text-slate-400 font-medium">/${r.war_total}</span></td>
            <td class="py-2.5 px-3 text-center font-mono text-xs font-bold text-slate-700">${r.main_cnt || 0}</td>
            <td class="py-2.5 px-3 text-center font-mono text-xs font-bold text-sky-600">${r.sub_cnt || 0}</td>
            <td class="py-2.5 px-3 text-center font-mono text-xs font-extrabold text-emerald-600">${r.joined_total}</td>
            <td class="py-2.5 px-3 text-center font-mono text-xs text-rose-600">${r.absent_cnt}</td>
            <td class="py-2.5 px-3 w-36">
                <div class="flex items-center gap-2">
                    <div class="flex-1 h-1.5 rounded-full bg-slate-200 overflow-hidden"><div class="h-full ${barColor}" style="width:${r.rate}%"></div></div>
                    <span class="font-mono text-xs font-bold ${rateColor} w-10 text-right">${r.rate}%</span>
                </div>
            </td>
        </tr>`;
    }).join('');

    const emptyHtml = report.rows.length === 0
        ? '<tr><td colspan="10" class="py-10 text-center text-sm text-slate-400">Chưa có thành viên nào (Đương Gia được tự động loại trừ).</td></tr>' : '';
    const noSessionHtml = (report.scrimTotal + report.warTotal) === 0
        ? '<div class="rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold px-3 py-2">Tháng này chưa có phiên Scrim / Bang Chiến nào. Hãy tạo phiên ở tab Lịch &amp; Điểm Danh.</div>' : '';

    const el = document.getElementById('tab-analytics');
    el.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-4">
            <div>
                <h1 class="text-lg font-extrabold text-slate-900">Báo Cáo Chuyên Cần Tháng ${mm}/${yy}</h1>
                <p class="text-xs text-slate-500">Thống kê số trận <strong>Scrim</strong> và <strong>Bang Chiến</strong> mỗi thành viên đã tham gia trong tháng</p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <div class="flex items-center gap-1 bg-white border border-slate-300 rounded-lg px-1 py-0.5">
                    <button onclick="shiftReportMonth(-1)" class="px-2 py-1 text-slate-600 hover:bg-slate-100 rounded font-bold cursor-pointer">‹</button>
                    <input type="month" value="${month}" onchange="changeReportMonth(this.value)" class="text-xs font-bold text-slate-900 bg-transparent focus:outline-none px-1">
                    <button onclick="shiftReportMonth(1)" class="px-2 py-1 text-slate-600 hover:bg-slate-100 rounded font-bold cursor-pointer">›</button>
                </div>
                <a href="/api/lineup/${activeBoard.presetId}/export-tactical.xlsx" class="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-3.5 py-2 rounded-lg">
                    Excel Bảng Chiến Thuật
                </a>
                <a href="/api/analytics/export.xlsx?month=${month}" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs px-3.5 py-2 rounded-lg">
                    Excel Báo Cáo Tháng ${mm}/${yy}
                </a>
            </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div class="bg-white rounded-xl border border-slate-200 p-3.5"><div class="text-[11px] font-bold uppercase text-slate-400">Trận Scrim</div><div class="text-2xl font-extrabold text-indigo-600">${report.scrimTotal}</div></div>
            <div class="bg-white rounded-xl border border-slate-200 p-3.5"><div class="text-[11px] font-bold uppercase text-slate-400">Trận Bang Chiến</div><div class="text-2xl font-extrabold text-amber-600">${report.warTotal}</div></div>
            <div class="bg-white rounded-xl border border-slate-200 p-3.5"><div class="text-[11px] font-bold uppercase text-slate-400">Tổng số trận</div><div class="text-2xl font-extrabold text-slate-900">${report.scrimTotal + report.warTotal}</div></div>
            <div class="bg-white rounded-xl border border-slate-200 p-3.5"><div class="text-[11px] font-bold uppercase text-slate-400">Chuyên cần TB</div><div class="text-2xl font-extrabold text-emerald-600">${report.avgRate}%</div></div>
        </div>

        ${noSessionHtml}

        <div class="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
            <div class="max-h-[560px] overflow-y-auto rounded-lg border border-slate-200">
                <table class="w-full text-left border-collapse">
                    <thead class="bg-slate-50 sticky top-0 text-[11px] font-bold uppercase text-slate-500 border-b border-slate-200">
                        <tr>
                            <th class="py-2.5 px-3">Hạng</th>
                            <th class="py-2.5 px-3">Thành Viên</th>
                            <th class="py-2.5 px-3">Hệ Phái</th>
                            <th class="py-2.5 px-3 text-center">Scrim<br><span class="font-medium normal-case">(tham gia/${report.scrimTotal})</span></th>
                            <th class="py-2.5 px-3 text-center">Bang Chiến<br><span class="font-medium normal-case">(tham gia/${report.warTotal})</span></th>
                            <th class="py-2.5 px-3 text-center">Chính thức</th>
                            <th class="py-2.5 px-3 text-center">Dự bị</th>
                            <th class="py-2.5 px-3 text-center">Tổng chuyên cần</th>
                            <th class="py-2.5 px-3 text-center">Báo Off</th>
                            <th class="py-2.5 px-3">Tỷ lệ</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}${emptyHtml}</tbody>
                </table>
            </div>
            <p class="text-[11px] text-slate-400 mt-2">
                “Tổng chuyên cần” tính cả <strong>60 Chính thức + Dự bị</strong> (được Port từ Bảng Chiến Thuật). Người <strong>Báo Off</strong> không tính chuyên cần.
                <strong class="text-amber-700">👑 Đương Gia (${escapeHtml((report.guildLeads || state.data.guildLeads || []).join(', '))})</strong> được tự động loại trừ, không port &amp; không tính chuyên cần.
            </p>
        </div>
    `;
}

// ======================== 5. SETTINGS VIEW (CLEAN SUB-TABS & HIGH-CONTRAST TABLE) ========================

function switchSettingsSubTab(subTab) {
    state.settingsSubTab = subTab;
    renderSettingsTab();
}

function renderSettingsTab() {
    const { settings, botStatus, classes, skills, members } = state.data;
    const currentLogo = '/images/guild-logo.png';
    const subTab = state.settingsSubTab || 'classes';

    const subTabBtn = (key, label) => {
        const active = subTab === key;
        return `
            <button type="button" onclick="switchSettingsSubTab('${key}')"
                    class="px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer ${active ? 'bg-blue-600 text-white shadow-xs' : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'}">
                ${label}
            </button>
        `;
    };

    let contentHtml = '';

    if (subTab === 'classes') {
        const classRowsHtml = classes.map((c, idx) => {
            const pal = getClassPalette(c);
            const memberCnt = (members || []).filter(m => m.is_active && m.class_id === c.id).length;
            const roleBadge = c.role === 'Tank'
                ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">🛡️ Tank (Đỡ đòn)</span>`
                : c.role === 'Heal'
                    ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-100 text-emerald-800 border border-emerald-300">🌿 Heal (Trị liệu)</span>`
                    : `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-blue-100 text-blue-800 border border-blue-300">⚔️ DPS (Sát thương)</span>`;

            return `
                <tr class="border-b border-slate-200/80 hover:bg-slate-50/80 transition">
                    <td class="py-3 px-4 font-mono text-xs font-bold text-slate-400">${idx + 1}</td>

                    <!-- Cột 1: Icon trong khung nền tối tương phản 100% + Tên Phái -->
                    <td class="py-3 px-4">
                        <div class="flex items-center gap-3">
                            <div class="w-9 h-9 rounded-xl flex items-center justify-center shadow-sm shrink-0"
                                 style="background:${pal.iconBg}; border: 2px solid ${pal.bar}">
                                <img src="${escapeHtml(c.icon_url)}" class="w-5 h-5 object-contain">
                            </div>
                            <div>
                                <div class="text-sm font-extrabold text-slate-900">${escapeHtml(c.name)}</div>
                                <div class="text-[11px] font-semibold text-slate-400">${memberCnt} thành viên trong bang</div>
                            </div>
                        </div>
                    </td>

                    <!-- Cột 2: Vai trò -->
                    <td class="py-3 px-4">${roleBadge}</td>

                    <!-- Cột 3: Xem trước Ô Màu Hiển Thị Trên Bảng Chiến Thuật -->
                    <td class="py-3 px-4">
                        <div class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-extrabold shadow-2xs"
                             style="background:${pal.bg}; color:${pal.text}; border-color:${pal.border}; border-left: 4px solid ${pal.bar}">
                            <span class="w-4 h-4 rounded flex items-center justify-center" style="background:${pal.iconBg}">
                                <img src="${escapeHtml(c.icon_url)}" class="w-3 h-3 object-contain">
                            </span>
                            <span>${escapeHtml(c.name)}</span>
                        </div>
                    </td>

                    <!-- Cột 4: Ô Nhập Mô Tả / Combo Mặc Định (Nền trắng, chữ đen rõ nét 100%) -->
                    <td class="py-3 px-4 w-80">
                        <input type="text"
                               list="combo-presets-list"
                               value="${escapeHtml(c.default_combo || '')}"
                               placeholder="Nhập combo / nhiệm vụ mặc định..."
                               onchange="quickUpdateClassCombo(${c.id}, this.value)"
                               class="w-full rounded-lg border border-slate-300 bg-white hover:border-slate-400 focus:border-blue-600 px-3 py-1.5 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition">
                    </td>

                    <!-- Cột 5: Nút Chỉnh sửa -->
                    <td class="py-3 px-4 text-right">
                        <button type="button" onclick="openEditClassModal(${c.id})"
                                class="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white text-xs font-bold transition cursor-pointer">
                            Đổi màu / Sửa
                        </button>
                    </td>
                </tr>
            `;
        }).join('');

        contentHtml = `
            <div class="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                <div class="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
                    <div>
                        <h2 class="text-base font-extrabold text-slate-900">Bảng Cấu Hình Hệ Phái &amp; Màu Sắc (${classes.length} phái)</h2>
                        <p class="text-xs text-slate-500 mt-0.5">Icon từng phái được đặt trên nền tối tương phản cao để nhìn rõ 100%. Gõ trực tiếp vào ô Combo để đổi nhanh.</p>
                    </div>
                    <button type="button" onclick="openEditClassModal(null)" class="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl shadow-xs cursor-pointer">
                        + Thêm Hệ Phái Mới
                    </button>
                </div>

                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead class="bg-slate-100/80 text-[11px] font-extrabold uppercase text-slate-500 border-b border-slate-200">
                            <tr>
                                <th class="py-3 px-4 w-12">#</th>
                                <th class="py-3 px-4">Hệ Phái &amp; Biểu Tượng</th>
                                <th class="py-3 px-4">Vai Trò</th>
                                <th class="py-3 px-4">Màu Hiển Thị Trên Bảng</th>
                                <th class="py-3 px-4">Combo / Mô Tả Mặc Định</th>
                                <th class="py-3 px-4 text-right">Tùy Chỉnh</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${classRowsHtml}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    } else if (subTab === 'combos') {
        const skillsHtml = skills.map(sk => `
            <div class="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs transition">
                <span class="font-bold text-slate-800">${escapeHtml(sk.name)}</span>
                <button onclick="deleteSkill(${sk.id})" title="Xóa combo này" class="w-6 h-6 rounded-lg hover:bg-rose-100 text-slate-400 hover:text-rose-600 font-bold cursor-pointer">✕</button>
            </div>
        `).join('');

        contentHtml = `
            <div class="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xs">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                    <div>
                        <h2 class="text-base font-extrabold text-slate-900">Kho Combo Kỹ Năng &amp; Nhiệm Vụ Gợi Ý (${skills.length} mẫu)</h2>
                        <p class="text-xs text-slate-500 mt-0.5">Danh sách này sẽ tự động xổ xuống khi bạn bấm vào ô Combo của bất kỳ thành viên nào trên Bảng Chiến Thuật</p>
                    </div>
                    <button onclick="openAddSkillModal()" class="bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold px-4 py-2 rounded-xl cursor-pointer">
                        + Thêm Combo Mẫu
                    </button>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    ${skillsHtml}
                </div>
            </div>
        `;
    } else if (subTab === 'discord') {
        const channels = state.data.channels || [];
        const inviteUrl = botStatus.inviteUrl || 'https://discord.com/oauth2/authorize?client_id=1575842762459324516&permissions=268528704&scope=bot';
        const bcSelected = settings.bangchien_channel_id || settings.default_attendance_channel_id || '';
        const scrimSelected = settings.scrim_channel_id || settings.default_attendance_channel_id || '';

        const bangChienChannelSelectHtml = channels.length > 0 ? `
            <select id="set-bangchien-ch" class="w-full rounded-lg border border-amber-300 bg-amber-50/40 px-3 py-2 text-sm font-semibold">
                <option value="">-- Chọn kênh Bang Chiến --</option>
                ${channels.map(c => `<option value="${c.id}" ${c.id === bcSelected ? 'selected' : ''}>#${escapeHtml(c.name)} (${c.id})</option>`).join('')}
            </select>
        ` : `<input id="set-bangchien-ch" type="text" value="${escapeHtml(bcSelected)}" placeholder="ID kênh Bang Chiến..." class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">`;

        const scrimChannelSelectHtml = channels.length > 0 ? `
            <select id="set-scrim-ch" class="w-full rounded-lg border border-indigo-300 bg-indigo-50/40 px-3 py-2 text-sm font-semibold">
                <option value="">-- Chọn kênh Scrim --</option>
                ${channels.map(c => `<option value="${c.id}" ${c.id === scrimSelected ? 'selected' : ''}>#${escapeHtml(c.name)} (${c.id})</option>`).join('')}
            </select>
        ` : `<input id="set-scrim-ch" type="text" value="${escapeHtml(scrimSelected)}" placeholder="ID kênh Scrim..." class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">`;

        contentHtml = `
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <!-- Logo & Thương hiệu -->
                <div class="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xs">
                    <div class="border-b border-slate-100 pb-3">
                        <h2 class="text-base font-extrabold text-slate-900">🛡️ Logo &amp; Thương Hiệu Bang Hội</h2>
                        <p class="text-xs text-slate-500 mt-0.5">Hiển thị trên thanh điều hướng và đóng dấu lên đầu ảnh xuất PNG 2×</p>
                    </div>
                    <div class="flex items-center gap-4">
                        <img src="${escapeHtml(currentLogo)}" alt="Luyện Hồn Tông" class="w-24 h-24 rounded-2xl object-cover shadow-md ring-2 ring-slate-200 bg-slate-900 shrink-0">
                        <div class="text-xs text-slate-500 leading-relaxed">
                            <div class="font-extrabold text-slate-800 text-sm mb-1">Luyện Hồn Tông · Nghịch Thủy Hàn</div>
                            Logo chính thức được cố định mặc định cho toàn bộ Web, Avatar Bot Discord, Form điểm danh và ảnh xuất PNG.
                        </div>
                    </div>
                </div>

                <!-- Kênh Discord -->
                <form onsubmit="submitSettingsForm(event)" class="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xs">
                    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                            <h2 class="text-base font-extrabold text-slate-900">🤖 Cấu Hình Kênh Discord &amp; Bang Hội</h2>
                            <p class="text-[11px] text-slate-500">
                                ${botStatus.connected
                ? `Đang kết nối Bot <strong>${escapeHtml(botStatus.username)}</strong> · Server: <strong>${escapeHtml(botStatus.guildName)}</strong>`
                : `Bot Token được bảo mật trong file <code class="bg-slate-100 px-1.5 py-0.5 rounded font-mono">.env</code> trên Server`}
                            </p>
                        </div>
                        <div class="flex items-center gap-2">
                            <span class="px-2.5 py-1 rounded text-xs font-bold ${botStatus.connected ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                                ${botStatus.connected ? '● Online: ' + escapeHtml(botStatus.username) : '○ Offline'}
                            </span>
                            <a href="${escapeHtml(inviteUrl)}" target="_blank" rel="noopener noreferrer"
                               class="px-2.5 py-1 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-bold transition">
                                ➕ Mời Bot Vào Server
                            </a>
                            <button type="button" onclick="reconnectBotNow()" class="px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer">
                                🔄 Kết nối lại
                            </button>
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">Tên Bang Hội</label>
                            <input id="set-guild-name" type="text" value="${escapeHtml(settings.guild_name || '')}" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-bold">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">Phụ đề / Khẩu hiệu</label>
                            <input id="set-guild-slogan" type="text" value="${escapeHtml(settings.guild_slogan || '')}" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block text-xs font-bold text-amber-800 mb-1">⚔️ Kênh Bang Chiến (Form, Ping &amp; Danh sách)</label>
                            ${bangChienChannelSelectHtml}
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-indigo-800 mb-1">🎯 Kênh Scrim (Form, Ping &amp; Danh sách)</label>
                            ${scrimChannelSelectHtml}
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">Discord Server ID (Guild ID)</label>
                            <input id="set-discord-guild" type="text" value="${escapeHtml(settings.discord_guild_id || botStatus.guildId || '')}" placeholder="Tự động nhận khi Bot vào Server" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">
                        </div>
                        <div>
                            <label class="block text-xs font-bold text-slate-700 mb-1">Role Ping &amp; Đồng Bộ Thành Viên (Tên hoặc ID)</label>
                            <input id="set-event-role" type="text" value="${escapeHtml(settings.event_role_id || '')}" placeholder="VD: Bang 1 (nhiều role cách nhau dấu phẩy; để trống/everyone = cả Server)" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">
                            <p class="text-[11px] text-slate-400 mt-1">Dùng chung cho cả tag Ping Discord và lọc người khi bấm Đồng Bộ Từ Discord.</p>
                        </div>
                    </div>
                    <div class="flex justify-end pt-2">
                        <button type="submit" class="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-5 py-2.5 rounded-lg cursor-pointer">
                            Lưu Cấu Hình
                        </button>
                    </div>
                </form>
            </div>
        `;
    } else if (subTab === 'security') {
        contentHtml = `
            <div class="max-w-xl bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xs">
                <div class="border-b border-slate-100 pb-3">
                    <h2 class="text-base font-extrabold text-slate-900">🔐 Đổi Tài Khoản &amp; Mật Khẩu Admin</h2>
                    <p class="text-xs text-slate-500 mt-0.5">Cập nhật tên đăng nhập và mật khẩu quản trị hệ thống</p>
                </div>
                <form onsubmit="submitChangeAdminCredentials(event)" class="space-y-4">
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Tên đăng nhập Admin mới</label>
                        <input id="adm-new-user" type="text" required value="${escapeHtml(settings.admin_username || 'admin')}" class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-bold">
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Mật khẩu hiện tại *</label>
                        <input id="adm-cur-pass" type="password" required placeholder="Nhập mật khẩu cũ..." class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-700 mb-1">Mật khẩu mới (Tối thiểu 6 ký tự) *</label>
                        <input id="adm-new-pass" type="password" required minlength="6" placeholder="Nhập mật khẩu mới..." class="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm">
                    </div>
                    <div class="flex justify-end pt-1">
                        <button type="submit" class="bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs px-5 py-2.5 rounded-lg cursor-pointer">
                            Lưu Tài Khoản Admin
                        </button>
                    </div>
                </form>
            </div>
        `;
    }

    const el = document.getElementById('tab-settings');
    el.innerHTML = `
        <div class="space-y-4">
            <!-- Thanh chuyển 4 mục Cấu hình rõ ràng, thoáng mắt -->
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex flex-wrap items-center gap-2">
                    ${subTabBtn('classes', '🎨 1. Bảng Hệ Phái & Màu Sắc')}
                    ${subTabBtn('combos', '⚡ 2. Kho Combo Kỹ Năng')}
                    ${subTabBtn('discord', '🛡️ 3. Thương Hiệu & Kênh Discord')}
                    ${subTabBtn('security', '🔐 4. Tài Khoản Admin')}
                </div>
            </div>

            ${contentHtml}
        </div>
    `;
}

function openLogoManagerModal() {
    const s = state.data?.settings || {};
    const currentLogo = s.guild_logo_url || '/images/guild-logo.svg';
    openModal(`
        <div class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold text-slate-900">🛡️ Đổi Logo &amp; Thương Hiệu Bang Hội</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>
            <div class="flex items-center gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <img src="${escapeHtml(currentLogo)}" class="w-16 h-16 rounded-2xl object-cover shadow ring-2 ring-white bg-slate-900 shrink-0">
                <div class="space-y-2">
                    <div class="flex flex-wrap gap-2">
                        <label class="px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer">
                            <span>📤 Chọn Ảnh Logo Từ Máy Tính</span>
                            <input type="file" accept="image/*" onchange="uploadCustomGuildLogo(this)" class="hidden">
                        </label>
                        <button type="button" onclick="resetDefaultGuildLogo()" class="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer">
                            Dùng Huy Hiệu Mặc Định
                        </button>
                    </div>
                    <p class="text-[11px] text-slate-500">Logo sẽ tự động cập nhật trên thanh Header và đóng dấu lên ảnh xuất PNG 2×.</p>
                </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Tên Bang Hội</label>
                    <input id="quick-guild-name" type="text" value="${escapeHtml(s.guild_name || '')}" class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Khẩu hiệu</label>
                    <input id="quick-guild-slogan" type="text" value="${escapeHtml(s.guild_slogan || '')}" class="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                </div>
            </div>
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-lg bg-slate-100 text-xs font-bold">Đóng</button>
                <button type="button" onclick="saveQuickBrandInfo()" class="px-5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold cursor-pointer">Lưu Thương Hiệu</button>
            </div>
        </div>
    `, 'max-w-lg');
}

async function saveQuickBrandInfo() {
    const guild_name = document.getElementById('quick-guild-name')?.value?.trim() || 'ĐIỀU BINH 60VS60';
    const guild_slogan = document.getElementById('quick-guild-slogan')?.value?.trim() || '';
    await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify({ guild_name, guild_slogan })
    });
    closeModal();
    await loadBootstrap(true);
    showToast('Đã cập nhật tên & khẩu hiệu Bang Hội!');
}

async function uploadCustomGuildLogo(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    try {
        const formData = new FormData();
        formData.append('logo', file);
        const resp = await fetch('/api/settings/upload-logo', {
            method: 'POST',
            body: formData
        });
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Lỗi tải ảnh');
        closeModal();
        await loadBootstrap(true);
        showToast(data.message || 'Đã cập nhật Logo Bang Hội!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function resetDefaultGuildLogo() {
    await apiFetch('/api/settings/reset-logo', { method: 'POST' });
    closeModal();
    await loadBootstrap(true);
    showToast('Đã khôi phục Logo Huy Hiệu mặc định!');
}

async function submitSettingsForm(e) {
    e.preventDefault();
    const bcCh = document.getElementById('set-bangchien-ch')?.value?.trim() || '';
    const scrimCh = document.getElementById('set-scrim-ch')?.value?.trim() || '';
    const payload = {
        guild_name: document.getElementById('set-guild-name').value.trim(),
        guild_slogan: document.getElementById('set-guild-slogan').value.trim(),
        discord_guild_id: document.getElementById('set-discord-guild').value.trim(),
        event_role_id: document.getElementById('set-event-role').value.trim(),
        bangchien_channel_id: bcCh,
        scrim_channel_id: scrimCh,
        default_attendance_channel_id: bcCh || scrimCh,
        default_lineup_channel_id: bcCh || scrimCh
    };
    await apiFetch('/api/settings', { method: 'POST', body: JSON.stringify(payload) });
    await loadBootstrap(true);
    showToast('Đã lưu cấu hình kênh Bang Chiến & Scrim!');
}

async function reconnectBotNow() {
    const res = await apiFetch('/api/bot/reconnect', { method: 'POST' });
    await loadBootstrap(true);
    if (res.success) showToast('Đã kết nối Discord Bot thành công!');
    else showToast(res.botStatus?.lastError || 'Chưa cấu hình DISCORD_BOT_TOKEN trong file .env', 'error');
}

function openAddSkillModal() {
    openModal(`
        <form onsubmit="submitAddSkill(event)" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold">+ Thêm Combo Kỹ Năng / Nhiệm Vụ</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 font-bold">✕</button>
            </div>
            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Chuỗi Combo / Nhiệm vụ *</label>
                <input id="sk-name" type="text" required placeholder="VD: TC - Thủy - Dây - Bình" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
            </div>
            <div class="flex justify-end gap-2 pt-2">
                <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold">Hủy</button>
                <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer">Thêm</button>
            </div>
        </form>
    `, 'max-w-md');
}

async function submitAddSkill(e) {
    e.preventDefault();
    const name = document.getElementById('sk-name').value.trim();
    await apiFetch('/api/skills', {
        method: 'POST',
        body: JSON.stringify({ name, short_name: name.slice(0, 3).toUpperCase(), category: 'Tùy chỉnh' })
    });
    closeModal();
    await loadBootstrap(true);
    showToast('Đã thêm Combo mới!');
}

async function deleteSkill(id) {
    await apiFetch(`/api/skills/${id}`, { method: 'DELETE' });
    await loadBootstrap(true);
    showToast('Đã xóa Combo.');
}

function openEditClassModal(classId) {
    const classes = state.data?.classes || [];
    const c = classId ? classes.find(x => x.id === classId) : null;
    const pal = c ? getClassPalette(c) : { bg: '#dbeafe', text: '#1e3a8a', bar: '#2563eb' };

    const iconList = [
        ['/icons/tovan.png', 'Tố Vấn (Hồng)'],
        ['/icons/thiety.png', 'Thiết Y (Vàng Cam)'],
        ['/icons/huyetha.png', 'Huyết Hà (Đỏ)'],
        ['/icons/thantuong.png', 'Thần Tương (Xanh Dương)'],
        ['/icons/toaimong.png', 'Toái Mộng (Xanh Băng)'],
        ['/icons/cuulinh.png', 'Cửu Linh (Tím)'],
        ['/icons/longngam.png', 'Long Ngâm (Xanh Ngọc)'],
        ['/icons/huyenco.png', 'Huyền Cơ (Vàng Kim)']
    ];

    const iconOpts = iconList.map(([url, label]) =>
        `<option value="${url}" ${c && c.icon_url === url ? 'selected' : ''}>${label}</option>`
    ).join('');

    openModal(`
        <form onsubmit="submitClassForm(event, ${classId || 'null'})" class="space-y-4">
            <div class="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 class="text-base font-extrabold text-slate-900">${c ? `🎨 Chỉnh Sửa Hệ Phái: ${escapeHtml(c.name)}` : '+ Thêm Hệ Phái Mới'}</h3>
                <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>

            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Tên Hệ Phái *</label>
                    <input id="cls-edit-name" type="text" required value="${escapeHtml(c?.name || '')}" placeholder="VD: Tố Vấn" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-bold">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Vai Trò (Role)</label>
                    <select id="cls-edit-role" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold">
                        <option value="DPS" ${c?.role === 'DPS' ? 'selected' : ''}>⚔️ DPS (Sát thương)</option>
                        <option value="Tank" ${c?.role === 'Tank' ? 'selected' : ''}>🛡️ Tank (Đỡ đòn)</option>
                        <option value="Heal" ${c?.role === 'Heal' ? 'selected' : ''}>🌿 Heal (Hồi máu / Hỗ trợ)</option>
                    </select>
                </div>
            </div>

            <div class="grid grid-cols-3 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Màu Nền Ô (Excel/Bảng)</label>
                    <input id="cls-edit-bg" type="color" value="${escapeHtml(pal.bg)}" class="w-full h-10 rounded-xl border border-slate-300 p-1 cursor-pointer">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Màu Vạch Đậm</label>
                    <input id="cls-edit-bar" type="color" value="${escapeHtml(pal.bar)}" class="w-full h-10 rounded-xl border border-slate-300 p-1 cursor-pointer">
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Màu Chữ</label>
                    <input id="cls-edit-text" type="color" value="${escapeHtml(pal.text)}" class="w-full h-10 rounded-xl border border-slate-300 p-1 cursor-pointer">
                </div>
            </div>

            <div class="grid grid-cols-2 gap-3">
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Biểu tượng (Icon)</label>
                    <select id="cls-edit-icon" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">
                        ${iconOpts}
                    </select>
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-700 mb-1">Emoji Discord</label>
                    <input id="cls-edit-emoji" type="text" value="${escapeHtml(c?.emoji || '⚔️')}" class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
                </div>
            </div>

            <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Combo Kỹ Năng / Nhiệm Vụ Mặc Định</label>
                <input id="cls-edit-combo" type="text" list="combo-presets-list" value="${escapeHtml(c?.default_combo || '')}" placeholder="VD: TC - Thủy - Dây - Bình, Kiếm Phá / VKQ..." class="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm">
            </div>

            <div class="flex items-center justify-between pt-2 border-t border-slate-100">
                ${c ? `
                    <button type="button" onclick="deleteClassById(${c.id})" class="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-bold cursor-pointer">
                        🗑️ Xóa Phái Này
                    </button>
                ` : '<div></div>'}
                <div class="flex gap-2">
                    <button type="button" onclick="closeModal()" class="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold">Hủy</button>
                    <button type="submit" class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer">Lưu Hệ Phái</button>
                </div>
            </div>
        </form>
    `, 'max-w-lg');
}

async function submitClassForm(e, classId) {
    e.preventDefault();
    const payload = {
        name: document.getElementById('cls-edit-name').value.trim(),
        role: document.getElementById('cls-edit-role').value,
        bg_hex: document.getElementById('cls-edit-bg').value,
        hex_color: document.getElementById('cls-edit-bar').value,
        text_hex: document.getElementById('cls-edit-text').value,
        icon_url: document.getElementById('cls-edit-icon').value,
        emoji: document.getElementById('cls-edit-emoji').value.trim() || '⚔️',
        default_combo: document.getElementById('cls-edit-combo').value.trim()
    };

    if (classId) {
        await apiFetch(`/api/classes/${classId}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
        await apiFetch('/api/classes', { method: 'POST', body: JSON.stringify(payload) });
    }
    closeModal();
    await loadBootstrap(true);
    showToast('Đã cập nhật thông tin Hệ phái!');
}

async function deleteClassById(classId) {
    if (!confirm('Xóa hệ phái này?')) return;
    try {
        await apiFetch(`/api/classes/${classId}`, { method: 'DELETE' });
        closeModal();
        await loadBootstrap(true);
        showToast('Đã xóa hệ phái.');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function quickUpdateClassCombo(classId, newCombo) {
    const c = (state.data?.classes || []).find(x => x.id === classId);
    if (!c) return;
    await apiFetch(`/api/classes/${classId}`, {
        method: 'PUT',
        body: JSON.stringify({
            ...c,
            default_combo: newCombo.trim()
        })
    });
    await loadBootstrap(true);
    showToast(`Đã lưu mô tả / combo cho phái ${c.name}!`);
}

async function submitChangeAdminCredentials(e) {
    e.preventDefault();
    try {
        const newUsername = document.getElementById('adm-new-user').value.trim();
        const currentPassword = document.getElementById('adm-cur-pass').value;
        const newPassword = document.getElementById('adm-new-pass').value;

        const res = await apiFetch('/api/auth/change-credentials', {
            method: 'POST',
            body: JSON.stringify({ currentPassword, newUsername, newPassword })
        });
        hideLoginGate(res.username);
        await loadBootstrap(true);
        showToast(res.message || 'Đã cập nhật tài khoản Admin!');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

window.addEventListener('DOMContentLoaded', async () => {
    switchTab('lineup');
    try {
        const status = await fetch('/api/auth/status').then(r => r.json());
        if (!status.authenticated) {
            showLoginGate(status);
        } else {
            hideLoginGate(status.username);
            await loadBootstrap(false);
        }
    } catch (_) {
        showLoginGate();
    }
});

