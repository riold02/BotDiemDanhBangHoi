window.guildHubLineup = (function () {
    const instances = new Map();
    let lastRenderedBlob = null;
    let lastPreviewObjectUrl = null;
    let lastRenderedFileName = 'bang-chien-thuat-60vs60.png';

    function clearVisualStates(state) {
        if (state.dragEl) {
            state.dragEl.classList.remove('gh-dragging');
            state.dragEl = null;
        }
        if (state.activeSlotEl) {
            state.activeSlotEl.classList.remove('gh-drop-active');
            state.activeSlotEl = null;
        }
        if (state.activePoolEl) {
            state.activePoolEl.classList.remove('gh-pool-drop-active');
            state.activePoolEl = null;
        }
        if (state.root) {
            state.root.classList.remove('gh-dragging-slot');
        }
        state.payload = null;
    }

    function loadImage(url) {
        return new Promise(function (resolve) {
            if (!url) {
                resolve(null);
                return;
            }
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = function () { resolve(img); };
            img.onerror = function () { resolve(null); };
            img.src = url;
        });
    }

    function roundRectPath(ctx, x, y, w, h, r) {
        const radius = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + radius, y);
        ctx.lineTo(x + w - radius, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
        ctx.lineTo(x + w, y + h - radius);
        ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
        ctx.lineTo(x + radius, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
        ctx.lineTo(x, y + radius);
        ctx.quadraticCurveTo(x, y, x + radius, y);
        ctx.closePath();
    }

    function drawEllipsizedText(ctx, text, x, y, maxWidth) {
        if (!text || maxWidth <= 4) return;
        if (ctx.measureText(text).width <= maxWidth) {
            ctx.fillText(text, x, y);
            return;
        }
        const ellipsis = '…';
        const ellWidth = ctx.measureText(ellipsis).width;
        let lo = 0;
        let hi = text.length;
        while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (ctx.measureText(text.slice(0, mid)).width + ellWidth <= maxWidth) {
                lo = mid;
            } else {
                hi = mid - 1;
            }
        }
        ctx.fillText(text.slice(0, lo) + ellipsis, x, y);
    }

    // Bảng màu Daylight Pastel hài hòa, dịu mắt cho Light Mode + Nền huy hiệu tối làm nổi bật Icon Hệ Phái
    const DAYLIGHT_CLASS_PALETTE = {
        tovan:     { bg: '#ffe4e6', text: '#881337', bar: '#f43f5e', iconBg: '#881337' }, // Hồng phấn Tố Vấn
        thiety:    { bg: '#fef3c7', text: '#78350f', bar: '#d97706', iconBg: '#451a03' }, // Vàng kem Thiết Y
        huyetha:   { bg: '#fee2e2', text: '#7f1d1d', bar: '#dc2626', iconBg: '#450a0a' }, // Đỏ san hô Huyết Hà
        thantuong: { bg: '#dbeafe', text: '#1e3a8a', bar: '#2563eb', iconBg: '#172554' }, // Xanh lam Thần Tương
        toaimong:  { bg: '#cffafe', text: '#164e63', bar: '#0891b2', iconBg: '#083344' }, // Xanh ngọc Toái Mộng
        cuulinh:   { bg: '#f3e8ff', text: '#581c87', bar: '#9333ea', iconBg: '#3b0764' }, // Tím lavender Cửu Linh
        longngam:  { bg: '#fef9c3', text: '#713f12', bar: '#ca8a04', iconBg: '#14532d' }, // Vàng kim Long Ngâm
        huyenco:   { bg: '#ffedd5', text: '#7c2d12', bar: '#ea580c', iconBg: '#431407' }  // Cam nhạt Huyền Cơ
    };

    // Tính toán các Nhóm Gộp / Tách liên tiếp trên 1 hàng 5 Team
    function computeGroupRuns(teamsSlice) {
        const runs = [];
        for (const t of teamsSlice) {
            const label = (t.zoneLabel || t.teamName || 'Nhóm').trim();
            const last = runs[runs.length - 1];
            if (last && last.zoneLabel === label) {
                last.teams.push(t);
                last.span++;
            } else {
                runs.push({
                    zoneLabel: label,
                    zoneColor: t.zoneColor || 'def',
                    span: 1,
                    teams: [t]
                });
            }
        }
        return runs;
    }

    // ======================== LIGHT STUDIO 2x PNG CANVAS RENDERER ========================
    // Vẽ chính xác trạng thái Gộp / Tách của các nhóm (Group Containers) trên nền Light Mode sắc nét
    async function buildLightStudioCanvasBlob(board) {
        const fontSans = '"Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        const dpr = 2;

        const mainTeams = board.mainTeams || [];
        const subTeams = [];

        const logoUrl = board.guildLogoUrl || '/images/guild-logo.png';
        const iconUrls = new Set([logoUrl, '/icons/tanker.png', '/icons/dps.png', '/icons/heal.png']);
        for (const t of [...mainTeams, ...subTeams]) {
            for (const s of (t.slots || [])) {
                if (s.classIconUrl) iconUrls.add(s.classIconUrl);
            }
        }
        const iconMap = new Map();
        await Promise.all(Array.from(iconUrls).map(async function (url) {
            const img = await loadImage(url);
            if (img) iconMap.set(url, img);
        }));

        const cols = 5;
        const nameColW = 146;
        const taskColW = 194;
        const singleTeamW = nameColW + taskColW; // 340px
        const groupGap = 12;                     // Khoảng cách giữa các Nhóm đã tách
        const outerPad = 20;

        // Tổng bề rộng 5 cột chuẩn (khi 5 nhóm tách rời có 4 khe groupGap)
        const gridW = cols * singleTeamW + (cols - 1) * groupGap; // 1748px
        const totalW = gridW + outerPad * 2;

        const brandHeaderH = 100;
        const zoneHeaderH = 30;
        const teamSubHeaderH = 26;
        const rowH = 30;
        const groupBoxH = zoneHeaderH + teamSubHeaderH + 6 * rowH; // 236px
        const rowGap = 16;

        // Đo trước số dòng Thông Báo Nhắc Nhở để khung Footer tự giãn hiển thị đầy đủ chi tiết không bị cắt chữ
        const dynGroupsForCalc = (board.dynamicGroups && board.dynamicGroups.length > 0)
            ? board.dynamicGroups
            : [
                { zoneLabel: 'Trụ 1', zoneColor: 'tru', leadName: board.leadTru1 },
                { zoneLabel: 'Trụ 2', zoneColor: 'tru', leadName: board.leadTru2 },
                { zoneLabel: 'Def 1', zoneColor: 'def', leadName: board.leadDef1 },
                { zoneLabel: 'Trụ 3', zoneColor: 'tru', leadName: board.leadTru3 },
                { zoneLabel: 'Trụ 4', zoneColor: 'tru', leadName: board.leadTru4 },
                { zoneLabel: 'Def 2', zoneColor: 'def', leadName: board.leadDef2 }
            ];
        // Bố cục 2 cột rộng cho <=4 đoàn, 3 cột cho 5-6 đoàn, 4-5 cột cho >6 đoàn — mỗi ô 2 dòng (Tên Đoàn ở trên, 👑 Lead ở dưới) không bao giờ bị cắt tên!
        const leadColsCalc = dynGroupsForCalc.length <= 2 ? Math.max(1, dynGroupsForCalc.length)
            : dynGroupsForCalc.length <= 4 ? 2
            : dynGroupsForCalc.length <= 6 ? 3
            : dynGroupsForCalc.length <= 8 ? 4
            : 5;
        const leadRowsCalc = Math.ceil(dynGroupsForCalc.length / leadColsCalc);
        const leadWCalc = Math.min(820, Math.max(540, leadColsCalc === 2 ? 720 : leadColsCalc === 3 ? 760 : 820));
        const leadCardH = 44;
        const leadGridGap = 6;
        const leadTotalH = leadRowsCalc * leadCardH + (leadRowsCalc - 1) * leadGridGap;
        const noticeMaxW = gridW - leadWCalc - 68;

        const wrapNoteLines = function (measureCtx, text, maxW, maxLines) {
            const rawLines = String(text || '').replace(/\r/g, '').split('\n');
            const out = [];
            for (const raw of rawLines) {
                const trimmed = raw.trim();
                if (!trimmed) continue;
                const words = trimmed.split(/\s+/);
                let line = '';
                for (const w of words) {
                    const test = line ? (line + ' ' + w) : w;
                    if (measureCtx.measureText(test).width <= maxW) {
                        line = test;
                    } else {
                        if (line) out.push(line);
                        line = w;
                        if (out.length >= maxLines) break;
                    }
                }
                if (line && out.length < maxLines) out.push(line);
                if (out.length >= maxLines) break;
            }
            return out.length > 0 ? out : ['Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20'];
        };

        const tmpCanvas = document.createElement('canvas');
        const tmpCtx = tmpCanvas.getContext('2d');
        tmpCtx.font = '700 14px ' + fontSans;
        const noteTextFull = board.notes || 'Yêu cầu tất cả mọi người trong danh sách và dự bị đều onl đầy đủ từ 19h20';
        const wrappedNoteLines = wrapNoteLines(tmpCtx, noteTextFull, noticeMaxW, 5);
        const noteLineH = 21;
        const footerH = Math.max(118, 78 + wrappedNoteLines.length * noteLineH, leadTotalH + 24);

        const hasSub = subTeams.length > 0;
        const subBlockH = hasSub ? (14 + teamSubHeaderH + 6 * rowH) : 0;

        const totalH = outerPad + brandHeaderH + 14 + groupBoxH + rowGap + groupBoxH + subBlockH + 14 + footerH + outerPad;

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(totalW * dpr);
        canvas.height = Math.round(totalH * dpr);
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        // Nền tổng thể Light Slate dịu mắt
        const bgG = ctx.createLinearGradient(0, 0, 0, totalH);
        bgG.addColorStop(0, '#e8edf7');
        bgG.addColorStop(1, '#f5f7fb');
        ctx.fillStyle = bgG;
        ctx.fillRect(0, 0, totalW, totalH);

        let curY = outerPad;

        // ---- Banner Header Fantasy (Logo + Tên Bang + Quân số) ----
        ctx.save();
        roundRectPath(ctx, outerPad, curY, gridW, brandHeaderH, 16);
        ctx.clip();
        const hg = ctx.createLinearGradient(outerPad, curY, outerPad + gridW, curY);
        hg.addColorStop(0, '#070b1a');
        hg.addColorStop(0.45, '#1b1646');
        hg.addColorStop(0.75, '#2a1457');
        hg.addColorStop(1, '#0b1226');
        ctx.fillStyle = hg;
        ctx.fillRect(outerPad, curY, gridW, brandHeaderH);

        const glowL = ctx.createRadialGradient(outerPad + 90, curY + brandHeaderH / 2, 10, outerPad + 90, curY + brandHeaderH / 2, 260);
        glowL.addColorStop(0, 'rgba(56,189,248,0.38)');
        glowL.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.fillStyle = glowL;
        ctx.fillRect(outerPad, curY, gridW, brandHeaderH);

        const glowR = ctx.createRadialGradient(outerPad + gridW - 260, curY + brandHeaderH / 2, 10, outerPad + gridW - 260, curY + brandHeaderH / 2, 360);
        glowR.addColorStop(0, 'rgba(168,85,247,0.35)');
        glowR.addColorStop(1, 'rgba(168,85,247,0)');
        ctx.fillStyle = glowR;
        ctx.fillRect(outerPad, curY, gridW, brandHeaderH);

        // Dải vàng kim phía dưới banner
        const gold = ctx.createLinearGradient(outerPad, 0, outerPad + gridW, 0);
        gold.addColorStop(0, 'rgba(251,191,36,0)');
        gold.addColorStop(0.5, 'rgba(251,191,36,0.95)');
        gold.addColorStop(1, 'rgba(251,191,36,0)');
        ctx.fillStyle = gold;
        ctx.fillRect(outerPad, curY + brandHeaderH - 3, gridW, 3);
        ctx.restore();

        roundRectPath(ctx, outerPad, curY, gridW, brandHeaderH, 16);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.stroke();

        const logoImg = iconMap.get(logoUrl);
        const logoSize = brandHeaderH - 22;
        let titleStartX = outerPad + 24;
        if (logoImg) {
            const lx = outerPad + 16;
            const ly = curY + 11;
            ctx.save();
            ctx.shadowColor = 'rgba(56,189,248,0.8)';
            ctx.shadowBlur = 18;
            roundRectPath(ctx, lx, ly, logoSize, logoSize, 16);
            ctx.fillStyle = '#000';
            ctx.fill();
            ctx.restore();
            ctx.save();
            roundRectPath(ctx, lx, ly, logoSize, logoSize, 16);
            ctx.clip();
            ctx.drawImage(logoImg, lx, ly, logoSize, logoSize);
            ctx.restore();
            roundRectPath(ctx, lx, ly, logoSize, logoSize, 16);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2;
            ctx.stroke();
            titleStartX = lx + logoSize + 20;
        }

        const guildTitle = (board.guildName || 'LUYỆN HỒN TÔNG').toUpperCase();
        const presetTitle = (board.presetName || 'BẢNG CHIẾN THUẬT 60VS60').toUpperCase();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = '900 26px ' + fontSans;
        const tg = ctx.createLinearGradient(0, curY + 14, 0, curY + 44);
        tg.addColorStop(0, '#fff7d6');
        tg.addColorStop(1, '#f59e0b');
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 6;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = tg;
        drawEllipsizedText(ctx, guildTitle, titleStartX, curY + 14, 520);
        ctx.restore();

        const guildTitleW = Math.min(520, ctx.measureText(guildTitle).width);
        ctx.font = '800 15px ' + fontSans;
        ctx.fillStyle = '#e0e7ff';
        drawEllipsizedText(ctx, presetTitle, titleStartX, curY + 50, 700);

        ctx.font = '600 12px ' + fontSans;
        ctx.fillStyle = '#a5b4fc';
        drawEllipsizedText(ctx, `${board.guildSlogan || 'Bảng Chiến Thuật Trụ 1–4 & DEF 1–2'}   ·   ${board.dateLabel || ''}`, titleStartX, curY + 74, 760);

        // Pill Quân số + Tank/DPS/Heal ở góc phải
        const pills = [
            { label: 'QUÂN SỐ', value: `${board.mainFilled || 0}/60`, color: '#fbbf24', icon: null },
            { label: 'TANK', value: String(board.roleCounts?.Tank || 0), color: '#60a5fa', icon: '/icons/tanker.png' },
            { label: 'DPS', value: String(board.roleCounts?.DPS || 0), color: '#f87171', icon: '/icons/dps.png' },
            { label: 'HEAL', value: String(board.roleCounts?.Heal || 0), color: '#4ade80', icon: '/icons/heal.png' }
        ];
        const pillW = 112;
        const pillH = 54;
        const pillGap = 10;
        let px = outerPad + gridW - 20 - (pills.length * pillW + (pills.length - 1) * pillGap);
        const py = curY + (brandHeaderH - pillH) / 2 - 2;
        for (const pl of pills) {
            roundRectPath(ctx, px, py, pillW, pillH, 12);
            ctx.fillStyle = 'rgba(15,23,42,0.72)';
            ctx.fill();
            ctx.strokeStyle = pl.color;
            ctx.lineWidth = 1.5;
            ctx.stroke();

            const pi = pl.icon ? iconMap.get(pl.icon) : null;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            if (pi) ctx.drawImage(pi, px + 10, py + 11, 20, 20);
            ctx.font = '800 10.5px ' + fontSans;
            ctx.fillStyle = '#cbd5e1';
            ctx.fillText(pl.label, px + (pi ? 36 : 12), py + 20);
            ctx.font = '900 22px ' + fontSans;
            ctx.fillStyle = pl.color;
            ctx.fillText(pl.value, px + 12, py + 40);
            px += pillW + pillGap;
        }

        curY += brandHeaderH + 14;

        const drawFiveTeamRow = function (teamsSlice, yTop) {
            const runs = computeGroupRuns(teamsSlice);
            let curX = outerPad;

            for (const run of runs) {
                // Chiều rộng của Khối Nhóm (nếu gộp k team thì cộng thêm (k-1)*groupGap để tổng chiều ngang 5 cột luôn bằng gridW)
                const boxW = run.span * singleTeamW + (run.span - 1) * groupGap;
                const teamUnitW = boxW / run.span;

                const isTru = run.zoneColor === 'tru';
                const isCustom = run.zoneColor === 'custom';
                const borderCol = isTru ? '#f59e0b' : isCustom ? '#6366f1' : '#10b981';
                const headerBg = isTru ? '#fef3c7' : isCustom ? '#e0e7ff' : '#d1fae5';
                const headerTextCol = isTru ? '#92400e' : isCustom ? '#3730a3' : '#065f46';

                // Vẽ khung Group Box bo góc
                ctx.save();
                ctx.shadowColor = 'rgba(15, 23, 42, 0.06)';
                ctx.shadowBlur = 10;
                ctx.shadowOffsetY = 3;
                roundRectPath(ctx, curX, yTop, boxW, groupBoxH, 10);
                ctx.fillStyle = '#ffffff';
                ctx.fill();
                ctx.restore();

                // Nội dung bên trong Group Box (Clip theo bo góc)
                ctx.save();
                roundRectPath(ctx, curX, yTop, boxW, groupBoxH, 10);
                ctx.clip();

                // 1. Header Nhóm (Gộp chung cho các team trong run)
                ctx.fillStyle = headerBg;
                ctx.fillRect(curX, yTop, boxW, zoneHeaderH);
                ctx.strokeStyle = borderCol;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(curX, yTop + zoneHeaderH);
                ctx.lineTo(curX + boxW, yTop + zoneHeaderH);
                ctx.stroke();

                ctx.font = '800 13px ' + fontSans;
                ctx.fillStyle = headerTextCol;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const groupCount = run.teams.reduce((acc, t) => acc + (t.occupiedCount || 0), 0);
                const groupMax = run.teams.length * 6;
                const groupLead = run.teams.map(t => t.zoneLead).find(Boolean) || '';
                const headerLabel = groupLead
                    ? `${run.zoneLabel.toUpperCase()}  (${groupCount}/${groupMax})   ·   👑 Lead: ${groupLead}`
                    : `${run.zoneLabel.toUpperCase()}  (${groupCount}/${groupMax})`;
                drawEllipsizedText(
                    ctx,
                    headerLabel,
                    curX + boxW / 2,
                    yTop + zoneHeaderH / 2 + 0.5,
                    boxW - 20
                );
                ctx.textAlign = 'left';

                // 2. Vẽ từng Team bên trong Nhóm
                for (let ti = 0; ti < run.teams.length; ti++) {
                    const team = run.teams[ti];
                    const tx = curX + ti * teamUnitW;
                    const tNameW = Math.round(teamUnitW * 0.43);
                    const tTaskW = teamUnitW - tNameW;
                    const thY = yTop + zoneHeaderH;

                    // Sub-header Tên Team
                    ctx.fillStyle = '#f8fafc';
                    ctx.fillRect(tx, thY, teamUnitW, teamSubHeaderH);

                    ctx.font = '800 11.5px ' + fontSans;
                    ctx.fillStyle = '#0f172a';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    drawEllipsizedText(ctx, team.teamName || 'Team', tx + tNameW / 2, thY + teamSubHeaderH / 2, tNameW - 10);

                    ctx.font = '700 10px ' + fontSans;
                    ctx.fillStyle = '#64748b';
                    drawEllipsizedText(ctx, 'COMBO / NHIỆM VỤ', tx + tNameW + tTaskW / 2, thY + teamSubHeaderH / 2, tTaskW - 10);

                    // 6 Dòng Slot
                    for (let sIdx = 0; sIdx < 6; sIdx++) {
                        const ry = thY + teamSubHeaderH + sIdx * rowH;
                        const slot = (team.slots || [])[sIdx];

                        // Đường kẻ ngang phân dòng
                        ctx.strokeStyle = '#e2e8f0';
                        ctx.lineWidth = 1;
                        ctx.beginPath();
                        ctx.moveTo(tx, ry);
                        ctx.lineTo(tx + teamUnitW, ry);
                        ctx.stroke();

                        if (slot && slot.isOccupied) {
                            const fallback = DAYLIGHT_CLASS_PALETTE[slot.classCode] || DAYLIGHT_CLASS_PALETTE.thantuong;
                            const pal = {
                                bg: slot.classBgHex || fallback.bg,
                                text: slot.classTextHex || fallback.text,
                                bar: slot.classHexColor || fallback.bar,
                                iconBg: fallback.iconBg || '#0f172a'
                            };

                            // Ô Trái: Nền pastel hệ phái + vạch màu đậm 3.5px bên trái
                            ctx.fillStyle = pal.bg;
                            ctx.fillRect(tx, ry, tNameW, rowH);
                            ctx.fillStyle = pal.bar;
                            ctx.fillRect(tx, ry, 3.5, rowH);

                            // Huy hiệu nền tối tương phản cao giúp Icon Hệ Phái PNG sắc nét 100%
                            const badgeSize = 18;
                            const badgeX = tx + 6;
                            const badgeY = ry + (rowH - badgeSize) / 2;
                            ctx.fillStyle = pal.iconBg;
                            roundRectPath(ctx, badgeX, badgeY, badgeSize, badgeSize, 4);
                            ctx.fill();

                            const clsImg = slot.classIconUrl ? iconMap.get(slot.classIconUrl) : null;
                            if (clsImg) {
                                ctx.drawImage(clsImg, badgeX + 1.5, badgeY + 1.5, badgeSize - 3, badgeSize - 3);
                            }

                            const prefix = (slot.isOverallLeader ? '👑 ' : '') + (slot.isTeamLeader ? '⭐ ' : '');
                            ctx.font = '700 11.5px ' + fontSans;
                            ctx.fillStyle = pal.text;
                            ctx.textAlign = 'left';
                            ctx.textBaseline = 'middle';
                            drawEllipsizedText(ctx, prefix + (slot.displayName || ''), tx + 27, ry + rowH / 2 + 0.5, tNameW - 31);

                            // Ô Phải: Combo Kỹ năng / Nhiệm vụ
                            ctx.fillStyle = '#ffffff';
                            ctx.fillRect(tx + tNameW, ry, tTaskW, rowH);
                            ctx.font = '600 11px ' + fontSans;
                            ctx.fillStyle = '#1e293b';
                            ctx.textAlign = 'center';
                            drawEllipsizedText(ctx, slot.roleTask || '', tx + tNameW + tTaskW / 2, ry + rowH / 2 + 0.5, tTaskW - 10);
                        } else {
                            ctx.fillStyle = '#ffffff';
                            ctx.fillRect(tx, ry, teamUnitW, rowH);
                            ctx.font = '500 10.5px ' + fontSans;
                            ctx.fillStyle = '#cbd5e1';
                            ctx.textAlign = 'left';
                            ctx.textBaseline = 'middle';
                            ctx.fillText(`#${sIdx + 1}`, tx + 10, ry + rowH / 2);
                        }

                        // Đường kẻ dọc giữa Cột Tên và Cột Combo
                        ctx.strokeStyle = '#e2e8f0';
                        ctx.beginPath();
                        ctx.moveTo(tx + tNameW, thY);
                        ctx.lineTo(tx + tNameW, thY + teamSubHeaderH + 6 * rowH);
                        ctx.stroke();
                    }

                    // Đường kẻ dọc ngăn cách giữa các Team nằm chung trong 1 Nhóm Gộp
                    if (ti > 0) {
                        ctx.strokeStyle = '#cbd5e1';
                        ctx.lineWidth = 1.5;
                        ctx.beginPath();
                        ctx.moveTo(tx, thY);
                        ctx.lineTo(tx, yTop + groupBoxH);
                        ctx.stroke();
                    }
                }

                ctx.restore();

                // Viền ngoài của Group Box
                roundRectPath(ctx, curX, yTop, boxW, groupBoxH, 10);
                ctx.strokeStyle = borderCol;
                ctx.lineWidth = 1.5;
                ctx.stroke();

                curX += boxW + groupGap;
            }
        };

        // Vẽ Hàng 1 (Teams 1-5)
        drawFiveTeamRow(mainTeams.slice(0, 5), curY);
        curY += groupBoxH + rowGap;

        // Vẽ Hàng 2 (Teams 6-10)
        drawFiveTeamRow(mainTeams.slice(5, 10), curY);
        curY += groupBoxH;

        // Vẽ Tổ Dự Bị (nếu có)
        if (hasSub) {
            curY += 14;
            for (let c = 0; c < subTeams.length && c < 5; c++) {
                const t = subTeams[c];
                const tx = outerPad + c * (singleTeamW + groupGap);
                const tNameW = nameColW;
                const tTaskW = taskColW;

                roundRectPath(ctx, tx, curY, singleTeamW, teamSubHeaderH + 6 * rowH, 8);
                ctx.fillStyle = '#ffffff';
                ctx.fill();
                ctx.strokeStyle = '#cbd5e1';
                ctx.stroke();

                ctx.fillStyle = '#e2e8f0';
                ctx.fillRect(tx, curY, singleTeamW, teamSubHeaderH);
                ctx.font = '800 11.5px ' + fontSans;
                ctx.fillStyle = '#1e293b';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(`${t.teamName} (${t.occupiedCount}/6)`, tx + singleTeamW / 2, curY + teamSubHeaderH / 2);

                for (let sIdx = 0; sIdx < 6; sIdx++) {
                    const ry = curY + teamSubHeaderH + sIdx * rowH;
                    const slot = (t.slots || [])[sIdx];
                    if (slot && slot.isOccupied) {
                        const pal = DAYLIGHT_CLASS_PALETTE[slot.classCode] || DAYLIGHT_CLASS_PALETTE.thantuong;
                        ctx.fillStyle = pal.bg;
                        ctx.fillRect(tx, ry, tNameW, rowH);
                        ctx.fillStyle = pal.bar;
                        ctx.fillRect(tx, ry, 3.5, rowH);
                        const sbX = tx + 6, sbY = ry + (rowH - 18) / 2;
                        ctx.fillStyle = pal.iconBg || '#0f172a';
                        roundRectPath(ctx, sbX, sbY, 18, 18, 4);
                        ctx.fill();
                        const sImg = slot.classIconUrl ? iconMap.get(slot.classIconUrl) : null;
                        if (sImg) ctx.drawImage(sImg, sbX + 1.5, sbY + 1.5, 15, 15);
                        ctx.font = '700 11px ' + fontSans;
                        ctx.fillStyle = pal.text;
                        ctx.textAlign = 'left';
                        drawEllipsizedText(ctx, slot.displayName || '', tx + 27, ry + rowH / 2 + 0.5, tNameW - 31);
                        ctx.textAlign = 'center';

                        ctx.font = '600 10.5px ' + fontSans;
                        ctx.fillStyle = '#334155';
                        drawEllipsizedText(ctx, slot.roleTask || 'Dự bị', tx + tNameW + tTaskW / 2, ry + rowH / 2, tTaskW - 10);
                    }
                }
            }
            curY += teamSubHeaderH + 6 * rowH;
        }

        // Khung Footer Thông Báo Chi Tiết (nhiều dòng) & Lead Động Theo Đoàn
        curY += 14;
        roundRectPath(ctx, outerPad, curY, gridW, footerH, 12);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Khối Thông Báo Nhắc Nhở Toàn Bang bên trái (nền vàng nhạt + vạch cam bên trái + chữ nhiều dòng sắc nét)
        const noticeBoxX = outerPad + 14;
        const noticeBoxY = curY + 12;
        const noticeBoxW = gridW - leadWCalc - 40;
        const noticeBoxH = footerH - 54;

        ctx.save();
        roundRectPath(ctx, noticeBoxX, noticeBoxY, noticeBoxW, noticeBoxH, 8);
        ctx.clip();
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(noticeBoxX, noticeBoxY, noticeBoxW, noticeBoxH);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(noticeBoxX, noticeBoxY, 4.5, noticeBoxH);
        ctx.restore();
        roundRectPath(ctx, noticeBoxX, noticeBoxY, noticeBoxW, noticeBoxH, 8);
        ctx.strokeStyle = '#fde68a';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.font = '800 10.5px ' + fontSans;
        ctx.fillStyle = '#b45309';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('📢 THÔNG BÁO NHẮC NHỞ TOÀN BANG', noticeBoxX + 14, noticeBoxY + 8);

        ctx.font = '700 14px ' + fontSans;
        ctx.fillStyle = '#0f172a';
        wrappedNoteLines.forEach((ln, li) => {
            drawEllipsizedText(ctx, ln, noticeBoxX + 14, noticeBoxY + 26 + li * noteLineH, noticeBoxW - 24);
        });

        // Nhãn Liên Hệ + Ngày/Phiên tự giãn đúng độ rộng chữ bên dưới khung nhắc nhở
        let badgeX = noticeBoxX;
        const badgeY = curY + footerH - 34;
        if (board.contactNote) {
            ctx.font = '800 11.5px ' + fontSans;
            const cText = '💬 ' + board.contactNote;
            const cW = Math.min(340, Math.max(150, ctx.measureText(cText).width + 26));
            roundRectPath(ctx, badgeX, badgeY, cW, 24, 6);
            ctx.fillStyle = '#dcfce7';
            ctx.fill();
            ctx.strokeStyle = '#22c55e';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#14532d';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            drawEllipsizedText(ctx, cText, badgeX + cW / 2, badgeY + 12, cW - 14);
            badgeX += cW + 10;
        }

        if (board.dateLabel) {
            ctx.font = '700 11.5px ' + fontSans;
            const dText = '📅 ' + board.dateLabel;
            const dW = Math.min(420, Math.max(180, ctx.measureText(dText).width + 26));
            roundRectPath(ctx, badgeX, badgeY, dW, 24, 6);
            ctx.fillStyle = '#f1f5f9';
            ctx.fill();
            ctx.strokeStyle = '#cbd5e1';
            ctx.stroke();
            ctx.fillStyle = '#334155';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            drawEllipsizedText(ctx, dText, badgeX + dW / 2, badgeY + 12, dW - 14);
        }

        // Bảng Lead ĐỘNG bên phải (mỗi thẻ 2 dòng: dòng 1 Tên Đoàn, dòng 2 👑 Lead — hiển thị đầy đủ 100%)
        const dynGroups = dynGroupsForCalc;
        const leadCols = leadColsCalc;
        const leadRows = leadRowsCalc;
        const leadW = leadWCalc;
        const leadX = outerPad + gridW - leadW - 14;
        const leadY = curY + Math.max(12, Math.floor((footerH - leadTotalH) / 2));
        const cellW = (leadW - (leadCols - 1) * leadGridGap) / leadCols;

        dynGroups.forEach((g, idx) => {
            const col = idx % leadCols;
            const row = Math.floor(idx / leadCols);
            const lx = leadX + col * (cellW + leadGridGap);
            const ly = leadY + row * (leadCardH + leadGridGap);

            const isTru = g.zoneColor === 'tru';
            const isCustom = g.zoneColor === 'custom';
            roundRectPath(ctx, lx, ly, cellW, leadCardH, 7);
            ctx.fillStyle = isTru ? '#fffbeb' : isCustom ? '#eef2ff' : '#ecfdf5';
            ctx.fill();
            ctx.strokeStyle = isTru ? '#f59e0b' : isCustom ? '#818cf8' : '#34d399';
            ctx.lineWidth = 1.2;
            ctx.stroke();

            // Dòng 1: Tên Đoàn đầy đủ
            ctx.font = '800 10px ' + fontSans;
            ctx.fillStyle = isTru ? '#b45309' : isCustom ? '#4338ca' : '#047857';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            drawEllipsizedText(ctx, String(g.zoneLabel || '').toUpperCase(), lx + 10, ly + 6, cellW - 18);

            // Dòng 2: Tên Lead nổi bật, không bao giờ bị cắt mất
            ctx.font = '800 13px ' + fontSans;
            ctx.fillStyle = '#0f172a';
            ctx.textBaseline = 'bottom';
            drawEllipsizedText(ctx, `👑 Lead: ${g.leadName || 'Chưa chọn'}`, lx + 10, ly + leadCardH - 6, cellW - 18);
        });

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '700 11px ' + fontSans;
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('LUYỆN HỒN TÔNG · NGHỊCH THỦY HÀN  —  ' + new Date().toLocaleString('vi-VN'), totalW / 2, totalH - outerPad / 2 - 2);

        return await new Promise(function (resolve) {
            canvas.toBlob(function (blob) { resolve(blob); }, 'image/png');
        });
    }

    return {
        DAYLIGHT_CLASS_PALETTE: DAYLIGHT_CLASS_PALETTE,
        computeGroupRuns: computeGroupRuns,

        renderLineupPreview: async function (imgElementId, boardJson) {
            try {
                if (document.fonts && document.fonts.ready) {
                    try { await document.fonts.ready; } catch (_) {}
                }
                const board = typeof boardJson === 'string' ? JSON.parse(boardJson) : boardJson;
                const blob = await buildLightStudioCanvasBlob(board);
                if (!blob) return false;

                lastRenderedBlob = blob;
                lastRenderedFileName = board.fileName || 'bang-chien-thuat-60vs60.png';

                if (lastPreviewObjectUrl) {
                    URL.revokeObjectURL(lastPreviewObjectUrl);
                }
                lastPreviewObjectUrl = URL.createObjectURL(blob);

                const imgEl = document.getElementById(imgElementId);
                if (imgEl) {
                    imgEl.src = lastPreviewObjectUrl;
                }
                return true;
            } catch (err) {
                console.error('Render lineup image error:', err);
                return false;
            }
        },

        downloadLastLineupImage: function () {
            if (!lastRenderedBlob) return false;
            const url = URL.createObjectURL(lastRenderedBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = lastRenderedFileName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
            return true;
        },

        uploadLastLineupImageToDiscord: async function (guildIdStr, channelIdStr, presetIdStr, includeSubTeams, pingEventRole, customMessage) {
            if (!lastRenderedBlob) {
                return { success: false, message: 'Chưa tạo được hình ảnh đội hình.' };
            }

            try {
                const formData = new FormData();
                formData.append('guildId', guildIdStr || '');
                formData.append('channelId', channelIdStr || '');
                formData.append('presetId', presetIdStr || '');
                formData.append('includeSubTeams', includeSubTeams ? 'true' : 'false');
                formData.append('pingEventRole', pingEventRole ? 'true' : 'false');
                formData.append('customMessage', customMessage || '');
                formData.append('image', lastRenderedBlob, lastRenderedFileName);

                const resp = await fetch('/api/lineup/send-discord-image', {
                    method: 'POST',
                    body: formData,
                    credentials: 'same-origin'
                });

                const data = await resp.json().catch(function () { return null; });
                if (!resp.ok) {
                    return {
                        success: false,
                        message: (data && data.message) ? data.message : ('Lỗi gửi ảnh lên Discord (HTTP ' + resp.status + ').')
                    };
                }

                return {
                    success: Boolean(data && data.success),
                    message: (data && data.message) ? data.message : 'Đã gửi hình ảnh đội hình lên Discord!'
                };
            } catch (err) {
                return { success: false, message: 'Lỗi kết nối khi gửi ảnh: ' + (err && err.message ? err.message : err) };
            }
        },

        initDragSupport: function (rootId, dotNetRef) {
            const root = document.getElementById(rootId);
            if (!root) return;

            const existing = instances.get(rootId);
            if (existing && existing.root === root) {
                existing.dotNetRef = dotNetRef;
                return;
            }

            if (existing) {
                this.disposeDragSupport(rootId);
            }

            const state = {
                root: root,
                dotNetRef: dotNetRef,
                payload: null,
                dragEl: null,
                activeSlotEl: null,
                activePoolEl: null
            };

            const getElement = function (target) {
                if (!target) return null;
                return target.nodeType === 3 ? target.parentElement : target;
            };

            const onDragStart = function (e) {
                const target = getElement(e.target);
                if (!target || !target.closest) return;

                if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return;

                const dragEl = target.closest('[data-drag-type]');
                if (!dragEl || !root.contains(dragEl)) return;

                const payload = {
                    type: dragEl.dataset.dragType || '',
                    memberId: dragEl.dataset.memberId ? Number(dragEl.dataset.memberId) : null,
                    teamId: dragEl.dataset.teamId ? Number(dragEl.dataset.teamId) : null,
                    slotIndex: dragEl.dataset.slotIndex !== undefined && dragEl.dataset.slotIndex !== '' ? Number(dragEl.dataset.slotIndex) : null,
                    extId: dragEl.dataset.extId || null,
                    extName: dragEl.dataset.extName || null,
                    extClass: dragEl.dataset.extClass ? Number(dragEl.dataset.extClass) : null
                };

                state.payload = payload;
                state.dragEl = dragEl;

                if (e.dataTransfer) {
                    try {
                        e.dataTransfer.setData('text/plain', JSON.stringify(payload));
                        e.dataTransfer.effectAllowed = 'move';
                    } catch (_) {}
                }

                requestAnimationFrame(function () {
                    if (state.dragEl === dragEl) {
                        dragEl.classList.add('gh-dragging');
                    }
                    if (payload.type === 'team-slot') {
                        root.classList.add('gh-dragging-slot');
                    }
                });
            };

            const onDragOver = function (e) {
                if (!state.payload) return;
                const target = getElement(e.target);
                if (!target || !target.closest) return;

                const slotEl = target.closest('[data-drop-slot]');
                if (slotEl && root.contains(slotEl)) {
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

                    if (state.activeSlotEl !== slotEl) {
                        if (state.activeSlotEl) state.activeSlotEl.classList.remove('gh-drop-active');
                        state.activeSlotEl = slotEl;
                        slotEl.classList.add('gh-drop-active');
                    }
                    if (state.activePoolEl) {
                        state.activePoolEl.classList.remove('gh-pool-drop-active');
                        state.activePoolEl = null;
                    }
                    return;
                }

                const poolEl = target.closest('[data-drop-pool]');
                if (poolEl && root.contains(poolEl) && state.payload.type === 'team-slot') {
                    e.preventDefault();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

                    if (state.activePoolEl !== poolEl) {
                        if (state.activePoolEl) state.activePoolEl.classList.remove('gh-pool-drop-active');
                        state.activePoolEl = poolEl;
                        poolEl.classList.add('gh-pool-drop-active');
                    }
                    if (state.activeSlotEl) {
                        state.activeSlotEl.classList.remove('gh-drop-active');
                        state.activeSlotEl = null;
                    }
                    return;
                }

                if (state.activeSlotEl) {
                    state.activeSlotEl.classList.remove('gh-drop-active');
                    state.activeSlotEl = null;
                }
                if (state.activePoolEl) {
                    state.activePoolEl.classList.remove('gh-pool-drop-active');
                    state.activePoolEl = null;
                }
            };

            const onDrop = function (e) {
                const target = getElement(e.target);
                if (!target || !target.closest) return;

                let payload = state.payload;
                if (!payload && e.dataTransfer) {
                    try {
                        const raw = e.dataTransfer.getData('text/plain');
                        if (raw && raw.startsWith('{')) {
                            payload = JSON.parse(raw);
                        }
                    } catch (_) {}
                }

                const slotEl = target.closest('[data-drop-slot]');
                const poolEl = target.closest('[data-drop-pool]');

                if (!payload) {
                    clearVisualStates(state);
                    return;
                }

                if (slotEl && root.contains(slotEl)) {
                    e.preventDefault();
                    e.stopPropagation();

                    const targetTeamId = Number(slotEl.dataset.teamId);
                    const targetSlotIndex = Number(slotEl.dataset.slotIndex);
                    const ref = state.dotNetRef;

                    clearVisualStates(state);

                    if (ref) {
                        ref.invokeMethodAsync('OnJsDropOnSlotAsync', JSON.stringify(payload), targetTeamId, targetSlotIndex)
                            .catch(function (err) { console.error('Lineup drop error:', err); });
                    }
                    return;
                }

                if (poolEl && root.contains(poolEl) && payload.type === 'team-slot') {
                    e.preventDefault();
                    e.stopPropagation();

                    const sourceTeamId = Number(payload.teamId);
                    const sourceSlotIndex = Number(payload.slotIndex);
                    const ref = state.dotNetRef;

                    clearVisualStates(state);

                    if (ref && !Number.isNaN(sourceTeamId) && !Number.isNaN(sourceSlotIndex)) {
                        ref.invokeMethodAsync('OnJsDropOnPoolAsync', sourceTeamId, sourceSlotIndex)
                            .catch(function (err) { console.error('Lineup pool drop error:', err); });
                    }
                    return;
                }

                clearVisualStates(state);
            };

            const onDragEnd = function () {
                clearVisualStates(state);
            };

            root.addEventListener('dragstart', onDragStart, true);
            root.addEventListener('dragover', onDragOver, false);
            root.addEventListener('drop', onDrop, false);
            document.addEventListener('dragend', onDragEnd, true);

            state.cleanup = function () {
                root.removeEventListener('dragstart', onDragStart, true);
                root.removeEventListener('dragover', onDragOver, false);
                root.removeEventListener('drop', onDrop, false);
                document.removeEventListener('dragend', onDragEnd, true);
                clearVisualStates(state);
            };

            instances.set(rootId, state);
        },

        disposeDragSupport: function (rootId) {
            const state = instances.get(rootId);
            if (!state) return;
            if (state.cleanup) state.cleanup();
            instances.delete(rootId);
        }
    };
})();

