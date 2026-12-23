/**
 * 1:1 Port of SummaryImageExporter.kt to HTML5 Canvas
 * Renders a crisp 1080px-wide summary card image ready for LINE sharing or downloading.
 * Supports circular profile pictures (avatarUrl) for members with automatic fallback to initial circle.
 */
(function () {
  "use strict";

  const tr = (th, en) => (window.TripI18n ? window.TripI18n.tr(th, en) : th);
  const isEn = () => (window.TripI18n ? window.TripI18n.isEnglish() : false);

  const EN_SHORT_MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
  ];

  function formatSummaryDate(millis, helpers, shortYear = false) {
    if (!millis) return "";
    if (isEn()) {
      const d = new Date(millis);
      if (Number.isNaN(d.getTime())) return "";
      const day = d.getDate();
      const month = EN_SHORT_MONTHS[d.getMonth()];
      const year = d.getFullYear();
      const yearStr = shortYear ? String(year).slice(-2) : String(year);
      return `${day} ${month} ${yearStr}`;
    }
    const raw =
      helpers && typeof helpers.formatThaiDate === "function"
        ? String(helpers.formatThaiDate(millis) || "")
        : "";
    return shortYear ? raw.replace(/\s\d{2}(\d{2})$/, " $1") : raw;
  }

  function localizeCategoryLabel(cat) {
    if (!cat) return tr("อื่นๆ", "Other");
    if (!isEn()) return cat.label;
    const key = cat.key || "";
    if (key) {
      if (key === "cafe") return "Cafe / Snacks";
      if (key === "supplies") return "Shared Supplies";
      if (key === "lodging") {
        return window.TripI18n
          ? window.TripI18n.categoryLabel("hotel", "Stay / Hotel")
          : "Stay / Hotel";
      }
      if (key === "transport") {
        return window.TripI18n
          ? window.TripI18n.categoryLabel("fuel", "Fuel / Travel")
          : "Fuel / Travel";
      }
      if (window.TripI18n) {
        const mapped = window.TripI18n.categoryLabel(key, cat.label);
        if (mapped && mapped !== cat.label) return mapped;
      }
    }
    const thMap = {
      "อาหาร": () => (window.TripI18n ? window.TripI18n.categoryLabel("food", "Food") : "Food"),
      "เครื่องดื่ม": () => (window.TripI18n ? window.TripI18n.categoryLabel("drink", "Drinks") : "Drinks"),
      "เดินทาง/น้ำมัน": () => (window.TripI18n ? window.TripI18n.categoryLabel("fuel", "Fuel / Travel") : "Fuel / Travel"),
      "รถ/เดินทาง": () => (window.TripI18n ? window.TripI18n.categoryLabel("transport", "Transport") : "Transport"),
      "ที่พัก": () => (window.TripI18n ? window.TripI18n.categoryLabel("hotel", "Stay / Hotel") : "Stay / Hotel"),
      "คาเฟ่/ของว่าง": () => "Cafe / Snacks",
      "บัตร/กิจกรรม": () => "Tickets / Activities",
      "ค่าเข้า/ตั๋ว": () => (window.TripI18n ? window.TripI18n.categoryLabel("ticket", "Tickets") : "Tickets"),
      "ของใช้ส่วนกลาง": () => "Shared Supplies",
      "ของฝาก/ช้อป": () => (window.TripI18n ? window.TripI18n.categoryLabel("shopping", "Shopping") : "Shopping"),
      "อื่นๆ": () => (window.TripI18n ? window.TripI18n.categoryLabel("other", "Other") : "Other")
    };
    const resolver = thMap[cat.label];
    return resolver ? resolver() : cat.label;
  }

  const IMG_WIDTH = 1080;
  const OUTER_PAD = 36;
  const CARD_LEFT = OUTER_PAD;
  const CARD_RIGHT = IMG_WIDTH - OUTER_PAD;
  const CARD_WIDTH = CARD_RIGHT - CARD_LEFT;
  const CARD_RADIUS = 40;
  const INNER_PAD = 44;
  const CONTENT_LEFT = CARD_LEFT + INNER_PAD;
  const CONTENT_RIGHT = CARD_RIGHT - INNER_PAD;
  const CONTENT_WIDTH = CONTENT_RIGHT - CONTENT_LEFT;
  const MAX_EXPENSE_ROWS = 14;

  const FONT_STACK = "'Google Sans', 'Plus Jakarta Sans', 'Noto Sans Thai', sans-serif";

  function makeFont(weight, sizePx) {
    return `${weight} ${sizePx}px ${FONT_STACK}`;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function fillRoundRect(ctx, x, y, w, h, r, fillStyle) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fillStyle;
    ctx.fill();
    ctx.restore();
  }

  function strokeRoundRect(ctx, x, y, w, h, r, strokeStyle, lineWidth = 2) {
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
  }

  function wrapTextLines(ctx, text, maxWidth, font, lineHeight) {
    ctx.save();
    ctx.font = font;
    const raw = (text || "").trim() || "-";
    const tokens = raw.split(/(\s+)/);
    const lines = [];
    let current = "";

    for (const token of tokens) {
      const test = current + token;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current.trim()) {
          lines.push(current.trim());
          current = "";
        }
        if (ctx.measureText(token).width > maxWidth) {
          let charBuf = "";
          for (const ch of Array.from(token)) {
            if (ctx.measureText(charBuf + ch).width <= maxWidth) {
              charBuf += ch;
            } else {
              if (charBuf) lines.push(charBuf);
              charBuf = ch;
            }
          }
          current = charBuf;
        } else {
          current = token.trimStart();
        }
      }
    }
    if (current.trim()) {
      lines.push(current.trim());
    }
    if (lines.length === 0) lines.push(raw);
    ctx.restore();

    return {
      lines,
      font,
      lineHeight,
      height: lines.length * lineHeight
    };
  }

  function ellipsizeText(ctx, text, maxWidth, font) {
    ctx.save();
    ctx.font = font;
    if (ctx.measureText(text).width <= maxWidth) {
      ctx.restore();
      return text;
    }
    const ellipsis = "…";
    const chars = Array.from(text);
    let low = 0;
    let high = chars.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const candidate = chars.slice(0, mid).join("") + ellipsis;
      if (ctx.measureText(candidate).width <= maxWidth) {
        low = mid;
      } else {
        high = mid - 1;
      }
    }
    ctx.restore();
    return chars.slice(0, low).join("") + ellipsis;
  }

  function drawWrappedLayout(ctx, layout, x, y, color) {
    ctx.save();
    ctx.font = layout.font;
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    layout.lines.forEach((line, idx) => {
      ctx.fillText(line, x, y + idx * layout.lineHeight);
    });
    ctx.restore();
  }

  function loadImageSafe(src) {
    return new Promise((resolve) => {
      if (!src || typeof src !== "string") {
        resolve(null);
        return;
      }
      const img = new Image();
      if (!src.startsWith("data:")) {
        img.crossOrigin = "anonymous";
      }
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function preloadMemberAvatars(members) {
    const map = new Map();
    if (!Array.isArray(members)) return map;
    await Promise.all(
      members.map(async (m) => {
        if (m && m.avatarUrl) {
          const img = await loadImageSafe(m.avatarUrl);
          if (img) {
            if (m.id) map.set(m.id, img);
            map.set(m.avatarUrl, img);
          }
        }
      })
    );
    return map;
  }

  function drawAvatar(ctx, memberOrName, cx, cy, radius, helpers, avatarImageMap) {
    const isObj = memberOrName && typeof memberOrName === "object";
    const name = isObj ? memberOrName.name || "" : String(memberOrName || "");
    const img =
      isObj && avatarImageMap
        ? avatarImageMap.get(memberOrName.id) ||
          (memberOrName.avatarUrl ? avatarImageMap.get(memberOrName.avatarUrl) : null)
        : null;

    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();

      const diameter = radius * 2;
      const scale = Math.max(diameter / img.naturalWidth, diameter / img.naturalHeight);
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      ctx.drawImage(img, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = "#E2E8F0";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
      return;
    }

    const color = helpers.avatarColorFor(name);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.font = makeFont(700, Math.round(radius * 0.92));
    ctx.fillStyle = "#FFFFFF";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(helpers.initialOf(name), cx, cy + 1);
    ctx.restore();
  }

  async function renderSummaryCanvas({
    tripName,
    members,
    expenses,
    balances,
    settlements,
    totalAmount,
    totalHeadcount,
    helpers,
    options = {}
  }) {
    const showAllExpenses = Boolean(options.showAllExpenses);
    const showRecorder = options.showRecorder !== false;
    const showCategoryStats = options.showCategoryStats !== false;
    if (document.fonts && document.fonts.ready) {
      try {
        await document.fonts.ready;
      } catch (_) {}
    }

    const avatarImageMap = await preloadMemberAvatars(members);

    const measureCanvas = document.createElement("canvas");
    const mCtx = measureCanvas.getContext("2d");

    const safeTripName = (tripName || "").trim() || tr("ทริปท่องเที่ยว", "Trip Summary");
    const titleFont = makeFont(700, 54);
    const titleLayout = wrapTextLines(mCtx, safeTripName, CONTENT_WIDTH, titleFont, 64);

    const totalFont = makeFont(700, 90);
    const totalText = `฿${helpers.formatAmount(totalAmount)}`;
    const totalLayout = wrapTextLines(mCtx, totalText, CONTENT_WIDTH, totalFont, 98);

    const statPills = [
      tr(`${totalHeadcount} คนหาร`, `${totalHeadcount} ${totalHeadcount === 1 ? "person" : "people"}`),
      tr(`${expenses.length} รายการ`, `${expenses.length} ${expenses.length === 1 ? "expense" : "expenses"}`)
    ];
    if (totalHeadcount > 0 && totalAmount > 0) {
      statPills.push(
        tr(
          `เฉลี่ย ~฿${helpers.formatAmount(totalAmount / totalHeadcount)}/คน`,
          `Avg ~฿${helpers.formatAmount(totalAmount / totalHeadcount)}/person`
        )
      );
    }

    const heroHeight =
      44 + 46 + 20 + titleLayout.height + 24 + 2 + 22 + 36 + totalLayout.height + 24 + 48 + 44;

    // Measure Settlements
    const transferTitleFont = makeFont(700, 36);
    const transferAmtFont = makeFont(700, 42);

    const transferLayouts = settlements.map((transfer) => {
      const amtText = `฿${helpers.formatAmount(transfer.amount)}`;
      mCtx.font = transferAmtFont;
      const amtWidth = mCtx.measureText(amtText).width;
      const avatarsBlockW = 58 + 44 + 58 + 20;
      const innerWidth = CONTENT_WIDTH - 56;
      const textWidth = Math.max(180, innerWidth - avatarsBlockW - amtWidth - 20);
      const lineText = tr(
        `${transfer.fromMember.name} โอนให้ ${transfer.toMember.name}`,
        `${transfer.fromMember.name} pays ${transfer.toMember.name}`
      );
      const tLayout = wrapTextLines(mCtx, lineText, textWidth, transferTitleFont, 44);
      const rawPp = (transfer.toMember.promptPay || "").trim();
      const promptPayText = rawPp
        ? tr(
            `พร้อมเพย์  ${helpers.formatPromptPay(rawPp)}`,
            `PromptPay  ${helpers.formatPromptPay(rawPp)}`
          )
        : null;
      const topBlockH = Math.max(58, tLayout.height);
      const ppBlockH = promptPayText ? 14 + 46 : 0;
      const rowH = 26 + topBlockH + ppBlockH + 26;
      return {
        transfer,
        height: rowH,
        titleLayout: tLayout,
        amountText: amtText,
        amountWidth: amtWidth,
        promptPayText
      };
    });

    // Measure Balances
    const balNameFont = makeFont(600, 36);
    const badgeFont = makeFont(700, 30);

    const balanceLayouts = balances.map((bal) => {
      let badgeText = tr("สมดุล", "Settled");
      let badgeBg = "#F1F5F9";
      let badgeFg = "#64748B";
      if (bal.netBalance > 0.01) {
        badgeText = tr(
          `ได้คืน +฿${helpers.formatAmount(bal.netBalance)}`,
          `Gets +฿${helpers.formatAmount(bal.netBalance)}`
        );
        badgeBg = "#ECFDF5";
        badgeFg = "#059669";
      } else if (bal.netBalance < -0.01) {
        badgeText = tr(
          `โอนเพิ่ม ฿${helpers.formatAmount(-bal.netBalance)}`,
          `Owes ฿${helpers.formatAmount(-bal.netBalance)}`
        );
        badgeBg = "#FFF7ED";
        badgeFg = "#EA580C";
      }
      mCtx.font = badgeFont;
      const badgeWidth = mCtx.measureText(badgeText).width + 38;
      const nameAvailableW = Math.max(180, CONTENT_WIDTH - 60 - 20 - badgeWidth - 20);
      const displayName =
        bal.member.headcount > 1
          ? tr(
              `${bal.member.name} (${bal.member.headcount} คน)`,
              `${bal.member.name} (${bal.member.headcount} ppl)`
            )
          : bal.member.name;
      const nLayout = wrapTextLines(mCtx, displayName, nameAvailableW, balNameFont, 44);
      const subText = tr(
        `จ่าย ฿${helpers.formatAmount(bal.totalPaid)} · หาร ฿${helpers.formatAmount(bal.actualCost)}`,
        `Paid ฿${helpers.formatAmount(bal.totalPaid)} · Share ฿${helpers.formatAmount(bal.actualCost)}`
      );
      const rowH = Math.max(60, nLayout.height + 6 + 36) + 28;
      return {
        balance: bal,
        height: rowH,
        nameLayout: nLayout,
        subText,
        badgeText,
        badgeBg,
        badgeFg,
        badgeWidth
      };
    });

    // Measure Category Breakdown
    const catStats =
      showCategoryStats && totalAmount > 0 && typeof helpers.computeCategoryStats === "function"
        ? helpers.computeCategoryStats(expenses)
        : [];
    let catSectionHeight = 0;
    let catPillRows = [];
    if (catStats.length > 0) {
      const catPillFont = makeFont(600, 26);
      mCtx.font = catPillFont;
      let curRow = [];
      let rowW = 0;
      catStats.forEach((cat) => {
        const catLabel = localizeCategoryLabel(cat);
        const text = `${cat.emoji} ${catLabel} ${Math.round(cat.percent)}%`;
        const w = mCtx.measureText(text).width + 38;
        if (curRow.length > 0 && rowW + 12 + w > CONTENT_WIDTH) {
          catPillRows.push(curRow);
          curRow = [];
          rowW = 0;
        }
        curRow.push({ ...cat, label: catLabel, text, width: w });
        rowW += (curRow.length > 1 ? 12 : 0) + w;
      });
      if (curRow.length > 0) catPillRows.push(curRow);
      catSectionHeight = 2 + 34 + 50 + 18 + 20 + 18 + catPillRows.length * 46 + Math.max(0, catPillRows.length - 1) * 10 + 24;
    }

    // Measure Expenses (sorted chronologically by dateMillis)
    const memberMap = new Map(members.map((m) => [m.id, m]));
    const expTitleFont = makeFont(500, 34);
    const expAmtFont = makeFont(700, 34);
    const sortedExpenses = [...expenses].sort(
      (a, b) => (a.dateMillis || a.createdAtMs || 0) - (b.dateMillis || b.createdAtMs || 0)
    );
    const visibleExpenses = showAllExpenses
      ? sortedExpenses
      : sortedExpenses.slice(0, MAX_EXPENSE_ROWS);

    const expenseLayouts = visibleExpenses.map((exp) => {
      const amtText = `฿${helpers.formatAmount(exp.amount)}`;
      mCtx.font = expAmtFont;
      const amtW = mCtx.measureText(amtText).width;
      const availW = Math.max(200, CONTENT_WIDTH - 48 - 18 - amtW - 20);
      const tLayout = wrapTextLines(
        mCtx,
        helpers.displayTitle(exp.title),
        availW,
        expTitleFont,
        42
      );
      const payerMember = memberMap.get(exp.payerId);
      const payerName = payerMember?.name || tr("ไม่ทราบ", "Unknown");
      const partLabel =
        members.length > 0 && exp.participantIds.length === members.length
          ? tr(`ทุกคน (${members.length})`, `Everyone (${members.length})`)
          : exp.participantIds
              .map((id) => memberMap.get(id)?.name)
              .filter(Boolean)
              .join(", ");
      const rawDateMs = exp.dateMillis || exp.createdAtMs;
      const dateText = rawDateMs ? formatSummaryDate(rawDateMs, helpers, true) : "";
      const splitBadge =
        exp.splitMode === "exact"
          ? tr(" · ระบุยอด", " · Exact")
          : exp.splitMode === "shares"
          ? tr(" · ตามหุ้น", " · Shares")
          : "";
      const subText = dateText
        ? tr(
            `${dateText} · ${payerName} จ่าย · หาร ${partLabel}${splitBadge}`,
            `${dateText} · Paid by ${payerName} · Split ${partLabel}${splitBadge}`
          )
        : tr(
            `${payerName} จ่าย · หาร ${partLabel}${splitBadge}`,
            `Paid by ${payerName} · Split ${partLabel}${splitBadge}`
          );
      const recorderText =
        showRecorder && exp.createdByName
          ? tr(`บันทึกโดย: ${exp.createdByName}`, `Added by: ${exp.createdByName}`)
          : "";
      const recorderH = recorderText ? 34 : 0;
      const rowH = Math.max(tLayout.height + 6 + 32 + recorderH, 68) + 20;
      return {
        titleLayout: tLayout,
        subText,
        recorderText,
        amountText: amtText,
        payerMember,
        dotColor: helpers.categoryStyleFor(exp.title, exp.category).color,
        height: rowH
      };
    });

    // Compute total height
    let y = OUTER_PAD + heroHeight;
    y += 38 + 50 + 22;
    if (transferLayouts.length === 0) {
      y += 90;
    } else {
      y +=
        transferLayouts.reduce((acc, r) => acc + r.height, 0) +
        (transferLayouts.length - 1) * 16;
    }
    y += 34;

    if (balanceLayouts.length > 0) {
      y += 2 + 34 + 50 + 16;
      y += balanceLayouts.reduce((acc, r) => acc + r.height, 0);
      y += 24;
    }

    if (catSectionHeight > 0) {
      y += catSectionHeight;
    }

    if (expenseLayouts.length > 0) {
      y += 2 + 34 + 50 + 16;
      y += expenseLayouts.reduce((acc, r) => acc + r.height, 0);
      if (!showAllExpenses && expenses.length > MAX_EXPENSE_ROWS) {
        y += 46;
      }
      y += 20;
    }

    y += 2 + 28 + 36 + 36;
    const totalHeight = Math.ceil(y + OUTER_PAD);

    // Create actual canvas and draw
    const canvas = document.createElement("canvas");
    canvas.width = IMG_WIDTH;
    canvas.height = totalHeight;
    const ctx = canvas.getContext("2d");

    const cardBottom = totalHeight - OUTER_PAD;
    ctx.fillStyle = "#EFF3F8";
    ctx.fillRect(0, 0, IMG_WIDTH, totalHeight);

    // Card drop shadow
    fillRoundRect(
      ctx,
      CARD_LEFT,
      OUTER_PAD + 8,
      CARD_WIDTH,
      cardBottom - OUTER_PAD + 4,
      CARD_RADIUS,
      "rgba(30, 41, 59, 0.09)"
    );

    // Clip to rounded card
    ctx.save();
    roundRectPath(ctx, CARD_LEFT, OUTER_PAD, CARD_WIDTH, cardBottom - OUTER_PAD, CARD_RADIUS);
    ctx.clip();

    // White card background
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(CARD_LEFT, OUTER_PAD, CARD_WIDTH, cardBottom - OUTER_PAD);

    // 1. Hero Header
    const heroBottom = OUTER_PAD + heroHeight;
    drawHeroSection(ctx, {
      top: OUTER_PAD,
      bottom: heroBottom,
      titleLayout,
      totalLayout,
      statPills,
      helpers
    });

    let curY = heroBottom + 38;

    // 2. Settlements Section
    curY = drawSectionHeader(ctx, {
      y: curY,
      accentColor: "#10B981",
      title: tr("สรุปการโอนเงิน", "Settlements"),
      rightBadge:
        settlements.length > 0
          ? tr(
              `${settlements.length} รายการโอน`,
              `${settlements.length} ${settlements.length === 1 ? "transfer" : "transfers"}`
            )
          : null,
      rightBadgeBg: "#ECFDF5",
      rightBadgeFg: "#059669"
    });
    curY += 22;

    if (transferLayouts.length === 0) {
      fillRoundRect(ctx, CONTENT_LEFT, curY, CONTENT_WIDTH, 90, 24, "#ECFDF5");
      strokeRoundRect(ctx, CONTENT_LEFT, curY, CONTENT_WIDTH, 90, 24, "#A7F3D0", 2);
      ctx.save();
      ctx.font = makeFont(600, 34);
      ctx.fillStyle = "#047857";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        tr("ยอดสมดุลแล้ว ไม่ต้องโอนเงินเพิ่มเติม", "All settled! No transfers needed."),
        IMG_WIDTH / 2,
        curY + 45
      );
      ctx.restore();
      curY += 90;
    } else {
      transferLayouts.forEach((row, idx) => {
        drawTransferRow(ctx, row, curY, helpers, avatarImageMap);
        curY += row.height;
        if (idx < transferLayouts.length - 1) curY += 16;
      });
    }
    curY += 34;

    // 3. Balances Section
    if (balanceLayouts.length > 0) {
      drawDivider(ctx, curY, "#E2E8F0");
      curY += 2 + 34;
      curY = drawSectionHeader(ctx, {
        y: curY,
        accentColor: "#4F46E5",
        title: tr("รายละเอียดรายคน", "Member Balances"),
        rightBadge: tr(
          `${balances.length} คน/กลุ่ม`,
          `${balances.length} ${balances.length === 1 ? "member" : "members"}`
        ),
        rightBadgeBg: "#EEF2FF",
        rightBadgeFg: "#4F46E5"
      });
      curY += 16;

      balanceLayouts.forEach((row, idx) => {
        drawBalanceRow(ctx, row, curY, idx === balanceLayouts.length - 1, helpers, avatarImageMap);
        curY += row.height;
      });
      curY += 24;
    }

    // 3.5 Category Stats Section
    if (catStats.length > 0) {
      drawDivider(ctx, curY, "#E2E8F0");
      curY += 2 + 34;
      curY = drawSectionHeader(ctx, {
        y: curY,
        accentColor: "#14B8A6",
        title: tr("สัดส่วนตามหมวดหมู่", "Spending by Category"),
        rightBadge: tr(
          `${catStats.length} หมวด`,
          `${catStats.length} ${catStats.length === 1 ? "category" : "categories"}`
        ),
        rightBadgeBg: "#CCFBF1",
        rightBadgeFg: "#0F766E"
      });
      curY += 18;

      // Stacked bar
      ctx.save();
      roundRectPath(ctx, CONTENT_LEFT, curY, CONTENT_WIDTH, 20, 10);
      ctx.clip();
      let bx = CONTENT_LEFT;
      catStats.forEach((cat, idx) => {
        const segW =
          idx === catStats.length - 1
            ? Math.max(4, CONTENT_RIGHT - bx)
            : Math.max(6, (cat.amount / totalAmount) * CONTENT_WIDTH);
        ctx.fillStyle = cat.color;
        ctx.fillRect(bx, curY, segW, 20);
        bx += segW;
      });
      ctx.restore();
      curY += 20 + 18;

      // Legend pills
      const pillFont = makeFont(600, 26);
      catPillRows.forEach((pillRow) => {
        let px = CONTENT_LEFT;
        pillRow.forEach((item) => {
          fillRoundRect(ctx, px, curY, item.width, 42, 21, `${item.color}1F`);
          ctx.save();
          ctx.font = pillFont;
          ctx.fillStyle = "#1E293B";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(item.text, px + 19, curY + 21);
          ctx.restore();
          px += item.width + 12;
        });
        curY += 46 + 10;
      });
      curY += 14;
    }

    // 4. Expenses Section
    if (expenseLayouts.length > 0) {
      drawDivider(ctx, curY, "#E2E8F0");
      curY += 2 + 34;
      curY = drawSectionHeader(ctx, {
        y: curY,
        accentColor: "#F59E0B",
        title: tr(`รายการค่าใช้จ่าย (${expenses.length})`, `Expenses (${expenses.length})`),
        rightBadge: null
      });
      curY += 16;

      expenseLayouts.forEach((row, idx) => {
        const isLast =
          idx === expenseLayouts.length - 1 &&
          (showAllExpenses || expenses.length <= MAX_EXPENSE_ROWS);
        drawExpenseRow(ctx, row, curY, isLast, helpers, avatarImageMap);
        curY += row.height;
      });

      if (!showAllExpenses && expenses.length > MAX_EXPENSE_ROWS) {
        ctx.save();
        ctx.font = makeFont(500, 30);
        ctx.fillStyle = "#64748B";
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText(
          tr(
            `และอีก ${expenses.length - MAX_EXPENSE_ROWS} รายการ...`,
            `and ${expenses.length - MAX_EXPENSE_ROWS} more...`
          ),
          IMG_WIDTH / 2,
          curY + 6
        );
        ctx.restore();
        curY += 46;
      }
      curY += 20;
    }

    // 5. Footer
    drawDivider(ctx, curY, "#E2E8F0");
    curY += 2 + 28;
    ctx.save();
    ctx.font = makeFont(500, 28);
    ctx.fillStyle = "#94A3B8";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(
      `Trip Expense Calculator  •  ${formatSummaryDate(Date.now(), helpers, false)}`,
      IMG_WIDTH / 2,
      curY
    );
    ctx.restore();

    ctx.restore(); // End card clip

    // Outer crisp card outline
    strokeRoundRect(
      ctx,
      CARD_LEFT,
      OUTER_PAD,
      CARD_WIDTH,
      cardBottom - OUTER_PAD,
      CARD_RADIUS,
      "#E2E8F0",
      2
    );

    return canvas;
  }

  function drawDivider(ctx, y, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(CONTENT_LEFT, y);
    ctx.lineTo(CONTENT_RIGHT, y);
    ctx.stroke();
    ctx.restore();
  }

  function drawHeroSection(ctx, { top, bottom, titleLayout, totalLayout, statPills, helpers }) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(CARD_LEFT, top, CARD_WIDTH, bottom - top);
    ctx.clip();

    const grad = ctx.createLinearGradient(CARD_LEFT, top, CARD_RIGHT, bottom);
    grad.addColorStop(0, "#1E1B4B");
    grad.addColorStop(0.55, "#4338CA");
    grad.addColorStop(1, "#7C3AED");
    ctx.fillStyle = grad;
    ctx.fillRect(CARD_LEFT, top, CARD_WIDTH, bottom - top);

    const glowX = CARD_RIGHT - 60;
    const glowY = top + 30;
    const glowRadius = CARD_WIDTH * 0.65;
    const radial = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, glowRadius);
    radial.addColorStop(0, "rgba(20, 184, 166, 0.5)");
    radial.addColorStop(1, "rgba(20, 184, 166, 0)");
    ctx.fillStyle = radial;
    ctx.beginPath();
    ctx.arc(glowX, glowY, glowRadius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
    ctx.beginPath();
    ctx.arc(CARD_LEFT + 70, bottom - 10, CARD_WIDTH * 0.28, 0, Math.PI * 2);
    ctx.fill();

    let y = top + 44;

    const tagFont = makeFont(600, 28);
    ctx.font = tagFont;
    const tagText = tr("สรุปค่าใช้จ่ายทริป", "Trip Expense Summary");
    const tagW = ctx.measureText(tagText).width + 38;
    fillRoundRect(ctx, CONTENT_LEFT, y, tagW, 46, 23, "rgba(255, 255, 255, 0.18)");
    ctx.fillStyle = "#FFFFFF";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(tagText, CONTENT_LEFT + 19, y + 23);

    ctx.save();
    ctx.font = makeFont(500, 28);
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(formatSummaryDate(Date.now(), helpers, false), CONTENT_RIGHT, y + 23);
    ctx.restore();

    y += 46 + 20;

    drawWrappedLayout(ctx, titleLayout, CONTENT_LEFT, y, "#FFFFFF");
    y += titleLayout.height + 24;

    drawDivider(ctx, y, "rgba(255, 255, 255, 0.22)");
    y += 2 + 22;

    ctx.font = makeFont(500, 30);
    ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(tr("ยอดค่าใช้จ่ายรวมทั้งหมด", "Total Trip Expenses"), CONTENT_LEFT, y);
    y += 36;

    drawWrappedLayout(ctx, totalLayout, CONTENT_LEFT, y, "#FFFFFF");
    y += totalLayout.height + 24;

    const pillFont = makeFont(600, 28);
    ctx.font = pillFont;
    let px = CONTENT_LEFT;
    for (const pill of statPills) {
      const pw = ctx.measureText(pill).width + 34;
      if (px + pw <= CONTENT_RIGHT) {
        fillRoundRect(ctx, px, y, pw, 48, 24, "rgba(255, 255, 255, 0.15)");
        ctx.fillStyle = "#FFFFFF";
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        ctx.fillText(pill, px + 17, y + 24);
        px += pw + 14;
      }
    }

    ctx.restore();
  }

  function drawSectionHeader(ctx, { y, accentColor, title, rightBadge, rightBadgeBg, rightBadgeFg }) {
    fillRoundRect(ctx, CONTENT_LEFT, y + 6, 10, 38, 5, accentColor);

    ctx.save();
    ctx.font = makeFont(700, 42);
    ctx.fillStyle = "#0F172A";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(title, CONTENT_LEFT + 24, y + 25);

    if (rightBadge) {
      ctx.font = makeFont(600, 28);
      const bw = ctx.measureText(rightBadge).width + 30;
      const bx = CONTENT_RIGHT - bw;
      fillRoundRect(ctx, bx, y + 3, bw, 44, 22, rightBadgeBg);
      ctx.fillStyle = rightBadgeFg;
      ctx.textAlign = "center";
      ctx.fillText(rightBadge, bx + bw / 2, y + 25);
    }
    ctx.restore();
    return y + 50;
  }

  function drawTransferRow(ctx, row, y, helpers, avatarImageMap) {
    fillRoundRect(ctx, CONTENT_LEFT, y, CONTENT_WIDTH, row.height, 26, "#F8FAFC");
    strokeRoundRect(ctx, CONTENT_LEFT, y, CONTENT_WIDTH, row.height, 26, "#E2E8F0", 2);

    const padX = 28;
    const innerTop = y + 26;
    const avatarRadius = 29;
    const fromCx = CONTENT_LEFT + padX + avatarRadius;
    const avatarCy = innerTop + avatarRadius;

    drawAvatar(ctx, row.transfer.fromMember, fromCx, avatarCy, avatarRadius, helpers, avatarImageMap);

    const arrowCx = fromCx + avatarRadius + 22;
    ctx.save();
    ctx.font = makeFont(700, 32);
    ctx.fillStyle = "#94A3B8";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("→", arrowCx, avatarCy);
    ctx.restore();

    const toCx = arrowCx + 22 + avatarRadius;
    drawAvatar(ctx, row.transfer.toMember, toCx, avatarCy, avatarRadius, helpers, avatarImageMap);

    const textStartX = toCx + avatarRadius + 20;
    drawWrappedLayout(ctx, row.titleLayout, textStartX, innerTop + 5, "#0F172A");

    ctx.save();
    ctx.font = makeFont(700, 42);
    ctx.fillStyle = "#4F46E5";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(row.amountText, CONTENT_RIGHT - padX, avatarCy);
    ctx.restore();

    if (row.promptPayText) {
      const ppTop = innerTop + Math.max(58, row.titleLayout.height) + 14;
      const ppFont = makeFont(600, 30);
      const maxTextW = Math.max(100, CONTENT_RIGHT - padX - textStartX - 32);
      const clippedPp = ellipsizeText(ctx, row.promptPayText, maxTextW, ppFont);
      ctx.save();
      ctx.font = ppFont;
      const ppW = Math.min(ctx.measureText(clippedPp).width + 32, CONTENT_RIGHT - padX - textStartX);
      fillRoundRect(ctx, textStartX, ppTop, ppW, 46, 14, "#EEF2FF");
      ctx.fillStyle = "#4338CA";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(clippedPp, textStartX + 16, ppTop + 23);
      ctx.restore();
    }
  }

  function drawBalanceRow(ctx, row, y, isLast, helpers, avatarImageMap) {
    const topPad = 14;
    const cy = y + topPad + 30;
    const avatarR = 30;
    drawAvatar(ctx, row.balance.member, CONTENT_LEFT + avatarR, cy, avatarR, helpers, avatarImageMap);

    const textX = CONTENT_LEFT + avatarR * 2 + 20;
    drawWrappedLayout(ctx, row.nameLayout, textX, y + topPad, "#0F172A");

    const subFont = makeFont(400, 30);
    const maxSubW = Math.max(120, CONTENT_RIGHT - row.badgeWidth - 20 - textX);
    const clippedSub = ellipsizeText(ctx, row.subText, maxSubW, subFont);
    ctx.save();
    ctx.font = subFont;
    ctx.fillStyle = "#64748B";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(clippedSub, textX, y + topPad + row.nameLayout.height + 6);
    ctx.restore();

    const badgeH = 48;
    const badgeTop = cy - badgeH / 2;
    const badgeLeft = CONTENT_RIGHT - row.badgeWidth;
    fillRoundRect(ctx, badgeLeft, badgeTop, row.badgeWidth, badgeH, 24, row.badgeBg);

    ctx.save();
    ctx.font = makeFont(700, 30);
    ctx.fillStyle = row.badgeFg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(row.badgeText, badgeLeft + row.badgeWidth / 2, badgeTop + badgeH / 2 + 1);
    ctx.restore();

    if (!isLast) {
      drawDivider(ctx, y + row.height - 1, "#F1F5F9");
    }
  }

  function drawExpenseRow(ctx, row, y, isLast, helpers, avatarImageMap) {
    const topPad = 12;
    const avatarR = 20;
    const avatarCx = CONTENT_LEFT + avatarR;
    const avatarCy = y + topPad + 24;

    if (row.payerMember) {
      drawAvatar(ctx, row.payerMember, avatarCx, avatarCy, avatarR, helpers, avatarImageMap);
      // Small category dot badge on bottom-right of payer avatar
      ctx.save();
      ctx.beginPath();
      ctx.arc(avatarCx + 14, avatarCy + 14, 7, 0, Math.PI * 2);
      ctx.fillStyle = row.dotColor;
      ctx.fill();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.beginPath();
      ctx.arc(CONTENT_LEFT + 14, avatarCy, 9, 0, Math.PI * 2);
      ctx.fillStyle = row.dotColor;
      ctx.fill();
      ctx.restore();
    }

    const textX = CONTENT_LEFT + 54;
    drawWrappedLayout(ctx, row.titleLayout, textX, y + topPad, "#1E293B");

    const amtFont = makeFont(700, 34);
    ctx.save();
    ctx.font = amtFont;
    ctx.fillStyle = "#334155";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.fillText(row.amountText, CONTENT_RIGHT, y + topPad + 2);
    const amtW = ctx.measureText(row.amountText).width;
    ctx.restore();

    const subFont = makeFont(400, 28);
    const maxSubW = Math.max(120, CONTENT_RIGHT - amtW - 20 - textX);
    const clippedSub = ellipsizeText(ctx, row.subText, maxSubW, subFont);
    ctx.save();
    ctx.font = subFont;
    ctx.fillStyle = "#64748B";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(clippedSub, textX, y + topPad + row.titleLayout.height + 6);
    ctx.restore();

    if (row.recorderText) {
      const recFont = makeFont(500, 24);
      const maxRecW = Math.max(120, CONTENT_RIGHT - amtW - 20 - textX);
      const clippedRec = ellipsizeText(ctx, row.recorderText, maxRecW, recFont);
      ctx.save();
      ctx.font = recFont;
      ctx.fillStyle = "#94A3B8";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(clippedRec, textX, y + topPad + row.titleLayout.height + 40);
      ctx.restore();
    }

    if (!isLast) {
      drawDivider(ctx, y + row.height - 1, "#F1F5F9");
    }
  }

  window.renderSummaryCanvas = renderSummaryCanvas;
})();
