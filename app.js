/**
 * Trip Expense Calculator — Web Application
 * Uses Firebase Compat SDK with built-in Web configuration (matching original index.html)
 * Supports friend profile pictures (avatarUrl) across UI, Friend Book, Cloud Sync, and Image Export.
 */
(function () {
  "use strict";

  const tr = (th, en) => (window.TripI18n ? window.TripI18n.tr(th, en) : th);
  const isEn = () => (window.TripI18n ? window.TripI18n.isEnglish() : false);
  const EN_SHORT_MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
  ];
  function getCategoryDisplayLabel(key, fallbackTh = "อื่นๆ") {
    return window.TripI18n ? window.TripI18n.categoryLabel(key, fallbackTh) : fallbackTh;
  }
  function getCategoryDisplayPlaceholder(key) {
    return window.TripI18n
      ? window.TripI18n.categoryPlaceholder(key)
      : "เช่น ค่าใช้จ่ายเบ็ดเตล็ด";
  }

  // ============================================================================
  // 1. Firebase Configuration & Initialization (Compat SDK)
  // ============================================================================

  const firebaseConfig = {
    apiKey: ["AIza", "SyCwvoRRmlGk6C", "-S2PbsZbkm2P5B2E98Hks"].join(""),
    authDomain: "trip-expense-calculator-9261b.firebaseapp.com",
    projectId: "trip-expense-calculator-9261b",
    storageBucket: "trip-expense-calculator-9261b.firebasestorage.app",
    messagingSenderId: "211000271288",
    appId: "1:211000271288:web:e76cc31d65834a09db6f4d",
    measurementId: "G-N4DE2DLX4W"
  };

  let auth = null;
  let db = null;
  let storage = null;
  let unsubscribeHistory = null;
  let unsubscribeUser = null;
  let unsubscribeSharedTripsList = null;
  let unsubscribeSharedTrip = null;
  let unsubscribeSharedExpenses = null;
  let sharedTripNameSyncTimer = null;
  let cloudAutoSyncTimer = null;
  let isJoiningSharedTrip = false;

  function initFirebase() {
    if (typeof window.firebase === "undefined") {
      console.warn("Firebase SDK not loaded.");
      state.authResolved = true;
      state.cloudHistoryLoaded = true;
      state.sharedTripsLoaded = true;
      if (state.showHomeView) renderHomeView();
      return;
    }
    try {
      if (!window.firebase.apps.length) {
        window.firebase.initializeApp(firebaseConfig);
      }
      auth = window.firebase.auth();
      db = window.firebase.firestore();
      storage = window.firebase.storage ? window.firebase.storage() : null;

      if (state.pendingReadOnlyToken) {
        openPublicReadOnlyView(state.pendingReadOnlyToken);
      }

      auth.onAuthStateChanged((currentUser) => {
        state.authResolved = true;
        state.currentUser = currentUser;
        if (currentUser) {
          saveAuthHint(currentUser);
        } else {
          clearAuthHint();
        }
        renderProfileHeader();

        if (unsubscribeHistory) {
          unsubscribeHistory();
          unsubscribeHistory = null;
        }
        if (unsubscribeUser) {
          unsubscribeUser();
          unsubscribeUser = null;
        }
        if (unsubscribeSharedTripsList) {
          unsubscribeSharedTripsList();
          unsubscribeSharedTripsList = null;
        }

        if (currentUser && db) {
          state.cloudHistoryLoaded = false;
          state.sharedTripsLoaded = false;
          const historyRef = db
            .collection("users")
            .doc(currentUser.uid)
            .collection("trips");

          unsubscribeHistory = historyRef
            .orderBy("createdAt", "desc")
            .limit(CLOUD_TRIPS_PAGE_SIZE)
            .onSnapshot(
              (snapshot) => {
                const loaded = [];
                snapshot.forEach((docSnap) => {
                  const data = docSnap.data() || {};
                  loaded.push(normalizeCloudTripDoc(docSnap.id, data));
                });
                state.cloudTrips = loaded;
                state.cloudHistoryLoaded = true;
                if (state.olderCloudTrips.length === 0) {
                  state.hasMoreCloudTrips = snapshot.docs.length >= CLOUD_TRIPS_PAGE_SIZE;
                  state.lastCloudTripDoc =
                    snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1] : null;
                }
                updateQuickActionCounts();
                if (!dom.sheetCloudTrips.classList.contains("hidden")) {
                  renderCloudTripsList();
                }
                if (state.showHomeView) {
                  renderHomeView();
                }

                // Real-time sync for the currently open personal Cloud trip
                if (
                  !state.isReadOnlyView &&
                  !isSharedTripActive() &&
                  state.tripId &&
                  !cloudAutoSyncTimer &&
                  !snapshot.metadata?.hasPendingWrites
                ) {
                  const activeRemote = loaded.find((t) => t.id === state.tripId);
                  if (activeRemote) {
                    if (activeRemote.publicViewToken && !state.publicViewToken) {
                      state.publicViewToken = activeRemote.publicViewToken;
                    }
                    const localSig = JSON.stringify({
                      tripName: state.tripName,
                      members: state.members,
                      expenses: state.expenses,
                      settlementStatus: state.settlementStatus || {}
                    });
                    const remoteSig = JSON.stringify({
                      tripName: activeRemote.tripName,
                      members: activeRemote.members,
                      expenses: activeRemote.expenses,
                      settlementStatus: activeRemote.settlementStatus || {}
                    });
                    if (localSig !== remoteSig) {
                      if (document.activeElement !== dom.tripNameInput) {
                        state.tripName = activeRemote.tripName;
                      }
                      state.members = activeRemote.members;
                      state.expenses = activeRemote.expenses;
                      state.settlementStatus = activeRemote.settlementStatus || {};
                      recalculateState({ skipAutoSync: true });
                    }
                  }
                }
              },
              (err) => {
                console.warn("History listener warning:", err);
                state.cloudHistoryLoaded = true;
                if (state.showHomeView) {
                  renderHomeView();
                }
              }
            );

          unsubscribeSharedTripsList = db
            .collection("sharedTrips")
            .where("allowedUids", "array-contains", currentUser.uid)
            .onSnapshot(
              (snapshot) => {
                const loaded = [];
                snapshot.forEach((docSnap) => {
                  const data = docSnap.data() || {};
                  loaded.push(normalizeSharedTripDoc(docSnap.id, data));
                });
                loaded.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
                state.sharedTrips = loaded;
                state.sharedTripsLoaded = true;
                updateQuickActionCounts();
                if (!dom.sheetCloudTrips.classList.contains("hidden")) {
                  renderCloudTripsList();
                }
                if (state.showHomeView) {
                  renderHomeView();
                }
              },
              (err) => {
                console.warn("Shared trips listener warning:", err);
                state.sharedTripsLoaded = true;
                if (state.showHomeView) {
                  renderHomeView();
                }
              }
            );

          unsubscribeUser = db
            .collection("users")
            .doc(currentUser.uid)
            .onSnapshot(
              (docSnap) => {
                if (docSnap.exists) {
                  const data = docSnap.data() || {};
                  if (Array.isArray(data.savedFriends)) {
                    const cloudFriends = data.savedFriends
                      .map((f) => ({
                        id: f.id || generateId("sf_"),
                        name: (f.name || "").trim(),
                        promptPay: (f.promptPay || "").trim(),
                        avatarUrl: f.avatarUrl || ""
                      }))
                      .filter((f) => f.name !== "");
                    state.friendBook = cloudFriends;
                    saveLocalFriendBook(cloudFriends);
                    updateQuickActionCounts();
                    renderMembersSection();
                    renderFriendBookList();
                    renderAddMemberBookSection();
                  }
                  if (Array.isArray(data.friendGroups)) {
                    const cloudGroups = data.friendGroups
                      .map((g) => ({
                        id: g.id || generateId("fg_"),
                        name: (g.name || "").trim(),
                        memberIds: Array.isArray(g.memberIds) ? g.memberIds.filter((id) => typeof id === "string") : []
                      }))
                      .filter((g) => g.name !== "");
                    state.friendGroups = cloudGroups;
                    saveLocalFriendGroups(cloudGroups);
                    renderMembersSection();
                    renderFriendBookList();
                    renderAddMemberBookSection();
                  }
                }
              },
              (err) => {
                console.warn("User doc listener warning:", err);
              }
            );

          if (!state.isReadOnlyView && !state.pendingReadOnlyToken) {
            if (state.pendingJoin) {
              processPendingJoinSharedTrip();
            } else if (state.sharedTripId) {
              attachSharedTripListeners(state.sharedTripId);
            }
          }

          if (!dom.sheetShareTrip.classList.contains("hidden")) {
            renderShareTripSheet();
          }
        } else {
          if (!state.isReadOnlyView) {
            detachSharedTripListeners();
            state.sharedTripMeta = null;
          }
          state.cloudTrips = [];
          state.olderCloudTrips = [];
          state.lastCloudTripDoc = null;
          state.hasMoreCloudTrips = false;
          state.cloudHistoryLoaded = false;
          state.sharedTripsLoaded = false;
          state.sharedTrips = [];
          state.friendBook = loadLocalFriendBook();
          state.friendGroups = loadLocalFriendGroups();
          updateQuickActionCounts();
          renderSharedTripBanner();
          renderReadOnlyBanner();
          renderMembersSection();
          renderExpensesSection();
          renderFriendBookList();
          if (!dom.sheetShareTrip.classList.contains("hidden")) {
            renderShareTripSheet();
          }
          if (state.pendingJoin && !state.isReadOnlyView && !state.pendingReadOnlyToken) {
            showJoinSharedTripDialog("signin");
          }
        }
      });
    } catch (err) {
      console.warn("Firebase init error:", err);
    }
  }

  function normalizeExpenseDoc(id, e = {}) {
    const parsedMillis = e.date
      ? parseIsoDateToMillis(e.date)
      : Number(e.dateMillis || e.createdAtMs) || Date.now();
    return {
      id: id || e.id || generateId("exp_"),
      title: e.title || "",
      amount: Number(e.amount) || 0,
      dateMillis: parsedMillis,
      payerId: e.payerId || "",
      participantIds: Array.isArray(e.participantIds) ? e.participantIds : [],
      receiptImageBase64: normalizeReceiptDataUrl(e.receiptUrl || e.receiptImageBase64),
      createdByUid: e.createdByUid || "",
      createdByName: e.createdByName || "",
      createdByEmail: e.createdByEmail || "",
      createdByAvatar: e.createdByAvatar || "",
      createdAtMs: Number(e.createdAtMs) || parsedMillis,
      updatedByUid: e.updatedByUid || "",
      updatedByName: e.updatedByName || "",
      updatedByAvatar: e.updatedByAvatar || "",
      updatedAtMs: Number(e.updatedAtMs) || 0,
      splitMode:
        e.splitMode === "exact" || e.splitMode === "shares" ? e.splitMode : "headcount",
      splitValues:
        e.splitValues && typeof e.splitValues === "object" ? { ...e.splitValues } : {},
      category: typeof e.category === "string" ? e.category : ""
    };
  }

  function normalizeCloudTripDoc(id, data) {
    const rawMembers = Array.isArray(data.friendsData) ? data.friendsData : [];
    const rawExpenses = Array.isArray(data.expensesData) ? data.expensesData : [];

    const members = rawMembers.map((m) => ({
      id: m.id || generateId("m_"),
      name: m.name || "",
      promptPay: m.promptPay || "",
      headcount: Math.max(1, Number(m.headcount) || 1),
      avatarUrl: m.avatarUrl || ""
    }));

    const expenses = rawExpenses.map((e) => normalizeExpenseDoc(e.id, e));
    const updatedAtMs =
      data.updatedAt?.toMillis?.() ||
      Number(data.updatedAtMs) ||
      data.createdAt?.toMillis?.() ||
      0;

    return {
      id,
      isShared: false,
      tripName: data.tripName || tr("ทริปไม่มีชื่อ", "Untitled Trip"),
      date: data.date || "",
      updatedAtMs,
      totalAmount:
        typeof data.totalAmount === "number"
          ? data.totalAmount
          : expenses.reduce((s, e) => s + e.amount, 0),
      summaryText: data.summaryText || "",
      settlementStatus:
        data.settlementStatus && typeof data.settlementStatus === "object"
          ? { ...data.settlementStatus }
          : {},
      publicViewToken: typeof data.publicViewToken === "string" ? data.publicViewToken : "",
      members,
      expenses
    };
  }

  function normalizeSharedTripDoc(id, data = {}) {
    const rawMembers = Array.isArray(data.friendsData) ? data.friendsData : [];
    const members = rawMembers.map((m) => ({
      id: m.id || generateId("m_"),
      name: m.name || "",
      promptPay: m.promptPay || "",
      headcount: Math.max(1, Number(m.headcount) || 1),
      avatarUrl: m.avatarUrl || ""
    }));

    return {
      id,
      isShared: true,
      tripName: data.tripName || tr("ทริปไม่มีชื่อ", "Untitled Trip"),
      date: data.date || "",
      ownerUid: data.ownerUid || "",
      ownerName: data.ownerName || "",
      ownerEmail: data.ownerEmail || "",
      ownerAvatar: data.ownerAvatar || "",
      inviteToken: data.inviteToken || "",
      shareEnabled: data.shareEnabled !== false,
      allowedUids: Array.isArray(data.allowedUids) ? data.allowedUids : [],
      collaborators:
        data.collaborators && typeof data.collaborators === "object"
          ? data.collaborators
          : {},
      totalAmount: Number(data.totalAmount) || 0,
      expensesCount: Number(data.expensesCount) || 0,
      updatedAtMs: Number(data.updatedAtMs) || 0,
      settlementStatus:
        data.settlementStatus && typeof data.settlementStatus === "object"
          ? { ...data.settlementStatus }
          : {},
      publicViewToken: typeof data.publicViewToken === "string" ? data.publicViewToken : "",
      members,
      expenses: []
    };
  }

  const renderSummaryCanvas = window.renderSummaryCanvas;

  // ============================================================================
  // 2. Constants & DesignKit Helpers (TripModels.kt & DesignKit.kt)
  // ============================================================================

  const DEFAULT_EXPENSE_CATEGORIES = [
    { key: "food", emoji: "🍲", label: "อาหาร", color: "#F97316", placeholder: "เช่น ค่าอาหาร, กับแกล้ม, หมูกระทะ" },
    { key: "drink", emoji: "🍻", label: "เครื่องดื่ม", color: "#EAB308", placeholder: "เช่น เบียร์, น้ำแข็ง, โซดา" },
    { key: "transport", emoji: "🚗", label: "เดินทาง/น้ำมัน", color: "#2563EB", placeholder: "เช่น ค่าน้ำมัน, ทางด่วน, ที่จอดรถ" },
    { key: "lodging", emoji: "🏨", label: "ที่พัก", color: "#A855F7", placeholder: "เช่น ค่าลานกางเต็นท์, โรงแรม, รีสอร์ท" },
    { key: "cafe", emoji: "☕", label: "คาเฟ่/ของว่าง", color: "#06B6D4", placeholder: "เช่น กาแฟ, ชานม, ขนม" },
    { key: "ticket", emoji: "🎫", label: "บัตร/กิจกรรม", color: "#EF4444", placeholder: "เช่น ค่าเข้าอุทยาน, ดำน้ำ, ทัวร์" },
    { key: "supplies", emoji: "🛒", label: "ของใช้ส่วนกลาง", color: "#22C55E", placeholder: "เช่น ถ่าน, ทิชชู่, ถุงขยะ" },
    { key: "other", emoji: "🧾", label: "อื่นๆ", color: "#7C8EA6", placeholder: "เช่น ค่าใช้จ่ายเบ็ดเตล็ด" }
  ];

  const CATEGORY_BY_KEY = new Map(DEFAULT_EXPENSE_CATEGORIES.map((c) => [c.key, c]));

  const AVATAR_PALETTE = [
    "#6366F1", "#8B5CF6", "#14B8A6", "#F59E0B",
    "#F43F5E", "#0EA5E9", "#10B981", "#D946EF",
    "#F97316"
  ];

  const BRAND_COLORS = {
    Indigo: "#4F46E5",
    Violet: "#7C3AED",
    Teal: "#14B8A6",
    Emerald: "#10B981",
    Amber: "#F59E0B",
    Orange: "#F97316",
    Rose: "#F43F5E",
    Sky: "#0EA5E9",
    Coffee: "#B45309"
  };

  const THAI_SHORT_MONTHS = [
    "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
    "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
  ];

  function generateId(prefix = "") {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return prefix ? `${prefix}${crypto.randomUUID()}` : crypto.randomUUID();
    }
    return `${prefix}${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function avatarColorFor(name = "") {
    const s = name.trim().toLowerCase();
    let h = 0;
    for (let i = 0; i < s.length; i++) {
      h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
    }
    const idx = (h & 0x7fffffff) % AVATAR_PALETTE.length;
    return AVATAR_PALETTE[idx];
  }

  function initialOf(name = "") {
    const trimmed = name.trim();
    for (const ch of Array.from(trimmed)) {
      const code = ch.charCodeAt(0);
      if (!/\s/.test(ch) && (code < 0x0e40 || code > 0x0e44)) {
        return ch.toUpperCase();
      }
    }
    return trimmed ? Array.from(trimmed)[0].toUpperCase() : "?";
  }

  function formatPromptPay(raw = "") {
    const digits = String(raw).replace(/\D/g, "");
    if (digits.length === 10) {
      return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    if (digits.length === 13) {
      return `${digits[0]}-${digits.slice(1, 5)}-${digits.slice(5, 10)}-${digits.slice(10, 12)}-${digits[12]}`;
    }
    return raw;
  }

  function displayTitle(title = "") {
    const stripped = String(title).replace(/^[^\p{L}\p{N}]+/u, "").trim();
    return stripped || title;
  }

  function detectCategoryKey(title = "") {
    const t = String(title).toLowerCase();
    const has = (...words) => words.some((w) => t.includes(w));
    if (has(
      "เต็นท์", "เต้นท์", "กางเต็นท์", "กางเต้นท์", "ลานกาง", "แคมป์", "camp",
      "glamping", "ที่พัก", "โรงแรม", "รีสอร์ท", "รีสอร์ต", "บ้านพัก", "ห้องพัก",
      "ค่าห้อง", "โฮมสเตย์", "homestay", "บังกะโล", "วิลล่า", "villa", "ค้างคืน",
      "hotel", "resort", "airbnb", "check-in"
    )) {
      return "lodging";
    }
    if (has(
      "น้ำมัน", "ค่ารถ", "เดินทาง", "ทางด่วน", "ค่าผ่านทาง", "ที่จอดรถ", "ค่าจอด",
      "เช่ารถ", "แก๊ส", "ngv", "lpg", "ชาร์จไฟ", "ev", "แท็กซี่", "ค่าวิน", "วิน",
      "สองแถว", "ตุ๊กตุ๊ก", "รถตู้", "เครื่องบิน", "ไฟลต์", "flight", "รถไฟ",
      "taxi", "grab", "bolt", "indrive", "toll", "parking", "ferry", "เฟอร์รี่",
      "รถ", "เรือ", "bts", "mrt"
    )) {
      return "transport";
    }
    if (has(
      "เครื่องดื่ม", "เบียร์", "เหล้า", "น้ำแข็ง", "โซดา", "มิกซ์", "มิกเซอร์",
      "ไวน์", "wine", "วิสกี้", "วอดก้า", "ค็อกเทล", "cocktail", "เหล้าปั่น",
      "น้ำอัดลม", "โค้ก", "เป๊ปซี่", "น้ำเปล่า", "น้ำดื่ม", "โซจู", "soju",
      "สาเก", "เหล้าขาว", "beer", "drink", "บาร์"
    )) {
      return "drink";
    }
    if (has(
      "กับแกล้ม", "กับข้าว", "อาหาร", "ของกิน", "มื้อ", "ข้าว", "กุ้ง", "ปิ้ง",
      "ย่าง", "ทอด", "ต้ม", "ผัด", "ชาบู", "บุฟ", "หมูกระทะ", "ซีฟู้ด", "ก๋วยเตี๋ยว",
      "ส้มตำ", "ลาบ", "หมู", "ไก่", "เนื้อ", "ปลา", "ทะเล", "ถั่ว", "ตลาด",
      "bbq", "บาร์บีคิว", "สเต็ก", "พิซซ่า", "เบอร์เกอร์", "ปิกนิก", "หม้อไฟ",
      "สุกี้", "มาม่า"
    )) {
      return "food";
    }
    if (has(
      "กาแฟ", "คาเฟ่", "ขนม", "ของว่าง", "ของหวาน", "ชา", "ชานม", "มัทฉะ",
      "matcha", "โกโก้", "เค้ก", "เบเกอรี่", "bakery", "ไอติม", "ไอศกรีม",
      "โรตี", "บิงซู", "น้ำปั่น", "cafe", "coffee", "tea", "dessert", "snack"
    )) {
      return "cafe";
    }
    if (has(
      "ตั๋ว", "บัตร", "ค่าเข้า", "เข้าชม", "อุทยาน", "กิจกรรม", "ดำน้ำ",
      "ล่องแก่ง", "ทัวร์", "tour", "คายัค", "ไกด์", "นวด", "สปา", "spa",
      "ค่าบริการ", "ticket", "park", "national park"
    )) {
      return "ticket";
    }
    if (has(
      "ของใช้", "ส่วนกลาง", "ซื้อของ", "มาร์ท", "7-11", "เซเว่น", "ถ่าน", "เตา",
      "ทิชชู่", "กระดาษ", "ถุงขยะ", "จาน", "ช้อน", "แก้ว", "น้ำยาล้าง", "ยา",
      "อุปกรณ์", "แม็คโคร", "makro", "โลตัส", "lotus", "บิ๊กซี", "big c",
      "ท็อปส์", "tops", "ซีเจ", "cj", "ซุปเปอร์", "supermarket", "มินิมาร์ท"
    )) {
      return "supplies";
    }
    return "other";
  }

  function categoryStyleFor(title = "", explicitCategory = "") {
    if (explicitCategory && CATEGORY_BY_KEY.has(explicitCategory)) {
      const c = CATEGORY_BY_KEY.get(explicitCategory);
      return { key: c.key, emoji: c.emoji, color: c.color, label: getCategoryDisplayLabel(c.key, c.label) };
    }
    const key = detectCategoryKey(title);
    const c = CATEGORY_BY_KEY.get(key) || CATEGORY_BY_KEY.get("other");
    return { key: c.key, emoji: c.emoji, color: c.color, label: getCategoryDisplayLabel(c.key, c.label) };
  }

  function computeCategoryStats(expenses = []) {
    const total = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    if (total <= 0) return [];
    const map = new Map();
    for (const exp of expenses) {
      const st = categoryStyleFor(exp.title, exp.category);
      const prev = map.get(st.label) || {
        label: st.label,
        emoji: st.emoji,
        color: st.color,
        amount: 0,
        count: 0
      };
      prev.amount += Number(exp.amount || 0);
      prev.count += 1;
      map.set(st.label, prev);
    }
    return Array.from(map.values())
      .sort((a, b) => b.amount - a.amount)
      .map((item) => ({
        ...item,
        percent: (item.amount / total) * 100
      }));
  }

  const {
    settlementKeyFor,
    formatEmvTlv,
    crc16Ccitt,
    buildPromptPayPayload,
    calculateBalances,
    calculateSettlements
  } = window.TripCalc || {};

  // ============================================================================
  // 3. TripCalculator Engine (TripCalculator.kt)
  // ============================================================================

  const numFmtFlexible = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });

  const numFmtTwoDec = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  function formatThaiDate(millis = Date.now()) {
    const d = new Date(millis);
    const day = d.getDate();
    if (isEn()) {
      const month = EN_SHORT_MONTHS[d.getMonth()];
      return `${day} ${month} ${d.getFullYear()}`;
    }
    const month = THAI_SHORT_MONTHS[d.getMonth()];
    const beYear = d.getFullYear() + 543;
    return `${day} ${month} ${beYear}`;
  }

  function pluralEn(count, singular, plural) {
    return `${count} ${count === 1 ? singular : plural || `${singular}s`}`;
  }

  function formatTripCardDate(trip) {
    if (!trip) return "";
    if (trip.updatedAtMs && Number.isFinite(trip.updatedAtMs) && trip.updatedAtMs > 0) {
      return formatThaiDate(trip.updatedAtMs);
    }
    const raw = String(trip.date || "").trim();
    if (!raw) return "";
    // Normalize legacy "d/M/YYYY HH:mm:ss" strings to drop seconds and match active locale era
    const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) {
      const day = Number(m[1]);
      const monthIdx = Number(m[2]) - 1;
      const yearNum = Number(m[3]);
      const ceYear = yearNum >= 2400 ? yearNum - 543 : yearNum;
      if (monthIdx >= 0 && monthIdx < 12) {
        return formatThaiDate(new Date(ceYear, monthIdx, day, 12, 0, 0).getTime());
      }
    }
    return raw.replace(/(\d{1,2}:\d{2}):\d{2}/, "$1");
  }

  function defaultTripName(millis = Date.now()) {
    return isEn() ? `Trip ${formatThaiDate(millis)}` : `ทริปวันที่ ${formatThaiDate(millis)}`;
  }

  function formatAmount(amount = 0) {
    const clean = Math.abs(amount) < 0.0001 ? 0 : amount;
    return numFmtFlexible.format(clean);
  }

  function formatAmountTwoDecimals(amount = 0) {
    const clean = Math.abs(amount) < 0.0001 ? 0 : amount;
    return numFmtTwoDec.format(clean);
  }

  function toIsoDateString(millis = Date.now()) {
    const d = new Date(millis);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function parseIsoDateToMillis(isoStr) {
    if (!isoStr) return Date.now();
    const [y, m, d] = isoStr.split("-").map(Number);
    if (!y || !m || !d) return Date.now();
    return new Date(y, m - 1, d, 12, 0, 0).getTime();
  }

  function generateLineSummary(tripName, members, expenses, balances, settlements) {
    const totalAmount = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const safeName = (tripName || "").trim() || defaultTripName();
    const lines = [];
    lines.push(tr(`🏕️ สรุปค่าใช้จ่าย: ${safeName}`, `🏕️ Trip Summary: ${safeName}`));
    lines.push(
      tr(
        `💰 ยอดรวมทั้งหมด: ${formatAmount(totalAmount)} บาท`,
        `💰 Total Expenses: ฿${formatAmount(totalAmount)}`
      )
    );
    lines.push(`━━━━━━━━━━━━━━`);
    lines.push(``);
    lines.push(tr(`👥 รายละเอียดต่อคน/กลุ่ม`, `👥 Breakdown by Person / Group`));
    for (const bal of balances) {
      lines.push(
        tr(
          `- ${bal.member.name} (${bal.member.headcount} คน): จ่ายแล้ว ${formatAmount(bal.totalPaid)} บ.`,
          `- ${bal.member.name} (${bal.member.headcount} ${bal.member.headcount > 1 ? "people" : "person"}): Paid ฿${formatAmount(bal.totalPaid)}`
        )
      );
    }
    lines.push(``);
    lines.push(tr(`💸 สรุปการเคลียร์ยอด`, `💸 Settlement Plan`));
    if (settlements.length === 0) {
      lines.push(tr(`✨ เคลียร์ยอดครบแล้ว ไม่มีใครต้องโอนเพิ่ม!`, `✨ All settled! No transfers needed.`));
    } else {
      for (const t of settlements) {
        lines.push(
          tr(
            `• ${t.fromMember.name} โอนให้ ${t.toMember.name} : ${formatAmountTwoDecimals(t.amount)} บาท`,
            `• ${t.fromMember.name} pays ${t.toMember.name}: ฿${formatAmountTwoDecimals(t.amount)}`
          )
        );
        if (t.toMember.promptPay && t.toMember.promptPay.trim()) {
          lines.push(tr(`   💳 พร้อมเพย์: ${t.toMember.promptPay.trim()}`, `   💳 PromptPay: ${t.toMember.promptPay.trim()}`));
        }
      }
    }
    return lines.join("\n").trimEnd();
  }

  const exporterHelpers = {
    avatarColorFor,
    initialOf,
    formatPromptPay,
    displayTitle,
    categoryStyleFor,
    computeCategoryStats,
    formatAmount,
    formatThaiDate
  };

  // ============================================================================
  // 4. LocalStorage & Application State (Compatible with both old & new keys)
  // ============================================================================

  const STORAGE_KEYS = {
    FRIEND_BOOK: "trip_saved_friends",
    FRIEND_BOOK_ALT: "trip_expense_friend_book",
    FRIEND_GROUPS: "trip_friend_groups",
    THEME: "trip_theme",
    DARK_MODE_ALT: "trip_expense_dark_mode",
    AUTH_HINT: "trip_auth_hint",
    ACTIVE_DRAFT: "trip_expense_active_draft"
  };

  function loadAuthHint() {
    try {
      if (window.__tripAuthHint && window.__tripAuthHint.signedIn) {
        return window.__tripAuthHint;
      }
      const raw = localStorage.getItem(STORAGE_KEYS.AUTH_HINT);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.signedIn ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function saveAuthHint(user) {
    if (!user) return;
    const hint = {
      signedIn: true,
      displayName: user.displayName || "",
      email: user.email || "",
      photoURL: user.photoURL || ""
    };
    state.authHint = hint;
    try {
      localStorage.setItem(STORAGE_KEYS.AUTH_HINT, JSON.stringify(hint));
      document.documentElement.setAttribute("data-auth-hint", "cloud");
    } catch (_) {}
  }

  function clearAuthHint() {
    state.authHint = null;
    window.__tripAuthHint = null;
    try {
      localStorage.removeItem(STORAGE_KEYS.AUTH_HINT);
      document.documentElement.removeAttribute("data-auth-hint");
    } catch (_) {}
  }

  function loadLocalFriendBook() {
    try {
      const rawPrimary = localStorage.getItem(STORAGE_KEYS.FRIEND_BOOK);
      const rawAlt = localStorage.getItem(STORAGE_KEYS.FRIEND_BOOK_ALT);
      const list = rawPrimary ? JSON.parse(rawPrimary) : rawAlt ? JSON.parse(rawAlt) : [];
      if (!Array.isArray(list)) return [];
      return list
        .map((f) => ({
          id: f.id || generateId("sf_"),
          name: (f.name || "").trim(),
          promptPay: (f.promptPay || "").trim(),
          avatarUrl: f.avatarUrl || ""
        }))
        .filter((f) => f.name !== "");
    } catch (_) {
      return [];
    }
  }

  function saveLocalFriendBook(friends) {
    try {
      const json = JSON.stringify(friends);
      localStorage.setItem(STORAGE_KEYS.FRIEND_BOOK, json);
      localStorage.setItem(STORAGE_KEYS.FRIEND_BOOK_ALT, json);
    } catch (_) {}
  }

  function loadLocalFriendGroups() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.FRIEND_GROUPS);
      const list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      return list
        .map((g) => ({
          id: g.id || generateId("fg_"),
          name: (g.name || "").trim(),
          memberIds: Array.isArray(g.memberIds) ? g.memberIds.filter((id) => typeof id === "string") : []
        }))
        .filter((g) => g.name !== "");
    } catch (_) {
      return [];
    }
  }

  function saveLocalFriendGroups(groups) {
    try {
      localStorage.setItem(STORAGE_KEYS.FRIEND_GROUPS, JSON.stringify(groups));
    } catch (_) {}
  }

  function loadDarkModePref() {
    try {
      const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME);
      if (savedTheme === "dark") return true;
      if (savedTheme === "light") return false;
      const rawAlt = localStorage.getItem(STORAGE_KEYS.DARK_MODE_ALT);
      if (rawAlt === "true") return true;
      if (rawAlt === "false") return false;
    } catch (_) {}
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  }

  function saveDarkModePref(isDark) {
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, isDark ? "dark" : "light");
      localStorage.setItem(STORAGE_KEYS.DARK_MODE_ALT, String(Boolean(isDark)));
    } catch (_) {}
  }

  function loadActiveDraft() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_DRAFT);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function parseJoinParamsFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const tripId = (params.get("sharedTrip") || "").trim();
      const token = (params.get("invite") || "").trim();
      if (tripId && token) {
        return { tripId, token };
      }
    } catch (_) {}
    return null;
  }

  function clearJoinParamsFromUrl() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("sharedTrip");
      url.searchParams.delete("invite");
      const clean = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state || {}, document.title, clean);
    } catch (_) {}
  }

  function parseReadOnlyParamFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const viewToken = (params.get("view") || "").trim();
      if (viewToken && /^[a-zA-Z0-9_-]{8,128}$/.test(viewToken)) {
        return viewToken;
      }
    } catch (_) {}
    return "";
  }

  function clearReadOnlyParamFromUrl() {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("view");
      const clean = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state || {}, document.title, clean);
    } catch (_) {}
  }

  function hasTripContent(t) {
    if (!t) return false;
    return (
      (Array.isArray(t.members) && t.members.length > 0) ||
      (Array.isArray(t.expenses) && t.expenses.length > 0) ||
      Boolean(t.tripId) ||
      Boolean(t.sharedTripId)
    );
  }

  function saveActiveDraft(options = {}) {
    if (state.isReadOnlyView) return;
    try {
      const force = Boolean(options && options.force);
      const currentHasContent = hasTripContent(state);
      if (!force && !currentHasContent) {
        const existing = loadActiveDraft();
        if (hasTripContent(existing)) {
          return;
        }
      }
      const keepTs = Boolean(options && options.keepTimestamp);
      const nextTs = keepTs ? state.draftUpdatedAtMs : Date.now();
      state.draftUpdatedAtMs = nextTs;
      const draft = {
        tripId: state.tripId,
        sharedTripId: state.sharedTripId,
        tripName: state.tripName,
        members: state.members,
        expenses: state.expenses,
        settlementStatus: state.settlementStatus,
        updatedAtMs: nextTs
      };
      localStorage.setItem(STORAGE_KEYS.ACTIVE_DRAFT, JSON.stringify(draft));
    } catch (_) {}
  }

  const savedDraft = loadActiveDraft();

  const state = {
    tripId: savedDraft?.tripId || "",
    sharedTripId: savedDraft?.sharedTripId || "",
    sharedTripMeta: null,
    tripName: savedDraft?.tripName || defaultTripName(),
    members: Array.isArray(savedDraft?.members) ? savedDraft.members : [],
    expenses: Array.isArray(savedDraft?.expenses) ? savedDraft.expenses : [],
    settlementStatus:
      savedDraft?.settlementStatus && typeof savedDraft.settlementStatus === "object"
        ? savedDraft.settlementStatus
        : {},
    draftUpdatedAtMs: Number(savedDraft?.updatedAtMs) || 0,
    showHomeView: true,
    friendBook: loadLocalFriendBook(),
    friendGroups: loadLocalFriendGroups(),
    selectedFriendGroupId: "",
    selectedPullFriendIds: new Set(),
    balances: [],
    settlements: [],
    expenseSearch: "",
    expenseSort: "date_desc",
    expenseFilter: "all",
    isDarkMode: loadDarkModePref(),
    currentUser: null,
    authResolved: false,
    authHint: loadAuthHint(),
    cloudTrips: [],
    olderCloudTrips: [],
    lastCloudTripDoc: null,
    hasMoreCloudTrips: false,
    cloudHistoryLoaded: false,
    sharedTripsLoaded: false,
    sharedTrips: [],
    cloudTripsTab: "private",
    publicViewToken: "",
    isReadOnlyView: false,
    readOnlyViewToken: "",
    readOnlyOwnerName: "",
    readOnlyUpdatedAtMs: 0,
    pendingReadOnlyToken: parseReadOnlyParamFromUrl(),
    pendingJoin: parseJoinParamsFromUrl(),
    isLoadingCloud: false,

    // Sheet / Modal temporary state
    addMemberHeadcount: 1,
    addMemberAvatarDataUrl: "",

    editingMemberId: null,
    editMemberHeadcount: 1,
    editMemberAvatarDataUrl: "",

    editingBookFriendId: null,
    friendBookAvatarDataUrl: "",
    directAvatarTargetBookFriendId: null,

    editingExpenseId: null,
    expenseFormDateMillis: Date.now(),
    expenseFormPayerId: "",
    expenseFormParticipants: new Set(),
    expenseFormSplitMode: "headcount",
    expenseFormExactValues: {},
    expenseFormShareValues: {},
    expenseFormCategory: "",
    expenseFormReceiptDataUrl: null,
    expenseFormReceiptFile: null,
    isUploadingReceipt: false,
    isSavingExpense: false,

    pendingDeleteExpenseId: null,
    lastDeletedExpense: null,
    activeQrTarget: null,
    activeSlipSettlementKey: null,

    latestSummaryCanvas: null
  };

  // ============================================================================
  // 5. DOM References
  // ============================================================================

  const dom = {
    // Home View & View Toggle
    homeView: document.getElementById("homeView"),
    tripView: document.getElementById("tripView"),
    btnBackToHome: document.getElementById("btnBackToHome"),
    btnHomeToggleLang: document.getElementById("btnHomeToggleLang"),
    btnHomeToggleTheme: document.getElementById("btnHomeToggleTheme"),
    homeThemeIcon: document.getElementById("homeThemeIcon"),
    btnHomeSignIn: document.getElementById("btnHomeSignIn"),
    homeUserProfileWrap: document.getElementById("homeUserProfileWrap"),
    btnHomeProfileAvatar: document.getElementById("btnHomeProfileAvatar"),
    homeUserAvatarImg: document.getElementById("homeUserAvatarImg"),
    homeUserAvatarFallback: document.getElementById("homeUserAvatarFallback"),
    homeCloudStatusIcon: document.getElementById("homeCloudStatusIcon"),
    homeCloudStatusText: document.getElementById("homeCloudStatusText"),
    homeProfileDropdown: document.getElementById("homeProfileDropdown"),
    homeUserDisplayName: document.getElementById("homeUserDisplayName"),
    homeUserEmail: document.getElementById("homeUserEmail"),
    btnHomeSignOut: document.getElementById("btnHomeSignOut"),
    homeGreetingTitle: document.getElementById("homeGreetingTitle"),
    homeGreetingSub: document.getElementById("homeGreetingSub"),
    homeCloudLoadingView: document.getElementById("homeCloudLoadingView"),
    homeLatestCard: document.getElementById("homeLatestCard"),
    homeLatestDot: document.getElementById("homeLatestDot"),
    homeLatestSectionLabel: document.getElementById("homeLatestSectionLabel"),
    homeLatestBadge: document.getElementById("homeLatestBadge"),
    homeLatestTitle: document.getElementById("homeLatestTitle"),
    homeLatestMeta: document.getElementById("homeLatestMeta"),
    homeLatestTotal: document.getElementById("homeLatestTotal"),
    btnHomeContinueLatest: document.getElementById("btnHomeContinueLatest"),
    homeActionsRow: document.getElementById("homeActionsRow"),
    btnHomeNewTrip: document.getElementById("btnHomeNewTrip"),
    btnHomeHistory: document.getElementById("btnHomeHistory"),
    homeHistorySub: document.getElementById("homeHistorySub"),
    homeEmptyStartCard: document.getElementById("homeEmptyStartCard"),
    btnHomeEmptyNewTrip: document.getElementById("btnHomeEmptyNewTrip"),
    btnHomeEmptySecondary: document.getElementById("btnHomeEmptySecondary"),
    homeEmptySecondaryIcon: document.getElementById("homeEmptySecondaryIcon"),
    homeEmptySecondaryText: document.getElementById("homeEmptySecondaryText"),
    btnHomeFriendBook: document.getElementById("btnHomeFriendBook"),
    homeFriendBookLabel: document.getElementById("homeFriendBookLabel"),
    btnHomeJoinLink: document.getElementById("btnHomeJoinLink"),
    homeRecentCard: document.getElementById("homeRecentCard"),
    btnHomeSeeAllHistory: document.getElementById("btnHomeSeeAllHistory"),
    homeRecentList: document.getElementById("homeRecentList"),
    homeGuestNoticeCard: document.getElementById("homeGuestNoticeCard"),
    btnHomeNoticeSignIn: document.getElementById("btnHomeNoticeSignIn"),
    dialogJoinByLink: document.getElementById("dialogJoinByLink"),
    inputJoinInviteLink: document.getElementById("inputJoinInviteLink"),
    btnCancelJoinByLink: document.getElementById("btnCancelJoinByLink"),
    btnSubmitJoinByLink: document.getElementById("btnSubmitJoinByLink"),

    metaThemeColor: document.getElementById("metaThemeColor"),
    btnHeroShareTrip: document.getElementById("btnHeroShareTrip"),
    btnToggleLang: document.getElementById("btnToggleLang"),
    btnToggleTheme: document.getElementById("btnToggleTheme"),
    themeIcon: document.getElementById("themeIcon"),

    btnSignIn: document.getElementById("btnSignIn"),
    userProfileWrap: document.getElementById("userProfileWrap"),
    btnProfileAvatar: document.getElementById("btnProfileAvatar"),
    userAvatarImg: document.getElementById("userAvatarImg"),
    userAvatarFallback: document.getElementById("userAvatarFallback"),
    profileDropdown: document.getElementById("profileDropdown"),
    userDisplayName: document.getElementById("userDisplayName"),
    userEmail: document.getElementById("userEmail"),
    btnSignOut: document.getElementById("btnSignOut"),

    tripNameInput: document.getElementById("tripNameInput"),
    tripNameInputWrap: document.getElementById("tripNameInputWrap"),
    btnClearTripName: document.getElementById("btnClearTripName"),
    tripNameEditIcon: document.getElementById("tripNameEditIcon"),
    tripNameWarning: document.getElementById("tripNameWarning"),
    btnSetToday: document.getElementById("btnSetToday"),
    heroTotalAmount: document.getElementById("heroTotalAmount"),
    pillHeadcount: document.getElementById("pillHeadcount"),
    pillExpenseCount: document.getElementById("pillExpenseCount"),
    pillAvgPerPerson: document.getElementById("pillAvgPerPerson"),

    qaFriendBook: document.getElementById("qaFriendBook"),
    qaFriendBookLabel: document.getElementById("qaFriendBookLabel"),
    qaHistory: document.getElementById("qaHistory"),
    qaHistoryLabel: document.getElementById("qaHistoryLabel"),
    qaSaveCloud: document.getElementById("qaSaveCloud"),
    qaSaveIcon: document.getElementById("qaSaveIcon"),
    qaSaveSpinner: document.getElementById("qaSaveSpinner"),
    qaSaveLabel: document.getElementById("qaSaveLabel"),
    qaNewTrip: document.getElementById("qaNewTrip"),

    // Shared Trip Banner
    sharedTripBanner: document.getElementById("sharedTripBanner"),
    sharedBannerDot: document.getElementById("sharedBannerDot"),
    sharedBannerTitle: document.getElementById("sharedBannerTitle"),
    sharedBannerRole: document.getElementById("sharedBannerRole"),
    sharedBannerSub: document.getElementById("sharedBannerSub"),
    sharedBannerAvatars: document.getElementById("sharedBannerAvatars"),
    btnBannerManageShare: document.getElementById("btnBannerManageShare"),

    // Members Card
    membersEmptyState: document.getElementById("membersEmptyState"),
    btnEmptyAddMember: document.getElementById("btnEmptyAddMember"),
    btnEmptyAddAllBook: document.getElementById("btnEmptyAddAllBook"),
    btnEmptyAddAllBookText: document.getElementById("btnEmptyAddAllBookText"),
    sheetPullFriends: document.getElementById("sheetPullFriends"),
    btnPullSheetAddAll: document.getElementById("btnPullSheetAddAll"),
    btnPullSheetAddAllText: document.getElementById("btnPullSheetAddAllText"),
    pullSheetGroupsSection: document.getElementById("pullSheetGroupsSection"),
    pullSheetGroupsList: document.getElementById("pullSheetGroupsList"),
    btnPullSheetClearSelected: document.getElementById("btnPullSheetClearSelected"),
    pullSheetSearchWrap: document.getElementById("pullSheetSearchWrap"),
    pullSheetSearch: document.getElementById("pullSheetSearch"),
    pullSheetFriendsList: document.getElementById("pullSheetFriendsList"),
    btnPullSheetConfirmSelected: document.getElementById("btnPullSheetConfirmSelected"),
    membersRowWrap: document.getElementById("membersRowWrap"),
    membersBubblesList: document.getElementById("membersBubblesList"),

    // Expenses Card
    expensesSubtitle: document.getElementById("expensesSubtitle"),
    btnSectionAddExpense: document.getElementById("btnSectionAddExpense"),
    expensesToolbar: document.getElementById("expensesToolbar"),
    expenseSearchInput: document.getElementById("expenseSearchInput"),
    btnClearExpenseSearch: document.getElementById("btnClearExpenseSearch"),
    expenseSortSelect: document.getElementById("expenseSortSelect"),
    expenseFilterChips: document.getElementById("expenseFilterChips"),
    expenseFilterEmpty: document.getElementById("expenseFilterEmpty"),
    expensesEmptyState: document.getElementById("expensesEmptyState"),
    expensesEmptyMsg: document.getElementById("expensesEmptyMsg"),
    btnFirstExpense: document.getElementById("btnFirstExpense"),
    expensesList: document.getElementById("expensesList"),

    // Category Stats Card
    categoryStatsCard: document.getElementById("categoryStatsCard"),
    categoryStatsSubtitle: document.getElementById("categoryStatsSubtitle"),
    categoryTopPill: document.getElementById("categoryTopPill"),
    categoryStackedBar: document.getElementById("categoryStackedBar"),
    categoryStatsList: document.getElementById("categoryStatsList"),

    // Balances Card
    balancesEmptyState: document.getElementById("balancesEmptyState"),
    balancesList: document.getElementById("balancesList"),

    // Settlements Card
    settlementsSubtitle: document.getElementById("settlementsSubtitle"),
    settlementsEmptyState: document.getElementById("settlementsEmptyState"),
    settlementsList: document.getElementById("settlementsList"),

    // Export Card & FAB
    btnOpenExportSheet: document.getElementById("btnOpenExportSheet"),
    sheetExportSummary: document.getElementById("sheetExportSummary"),
    btnCopyLineSummary: document.getElementById("btnCopyLineSummary"),
    btnShareImageSummary: document.getElementById("btnShareImageSummary"),
    btnShareTextSummary: document.getElementById("btnShareTextSummary"),
    btnExportCsv: document.getElementById("btnExportCsv"),
    btnOpenShareTripSheet: document.getElementById("btnOpenShareTripSheet"),
    btnOpenShareTripText: document.getElementById("btnOpenShareTripText"),
    fabAddExpense: document.getElementById("fabAddExpense"),

    // Add Member Sheet
    sheetAddMember: document.getElementById("sheetAddMember"),
    addMemberAvatarInput: document.getElementById("addMemberAvatarInput"),
    btnPickAddMemberAvatar: document.getElementById("btnPickAddMemberAvatar"),
    addMemberAvatarPreview: document.getElementById("addMemberAvatarPreview"),
    btnAddMemberUploadPhoto: document.getElementById("btnAddMemberUploadPhoto"),
    btnAddMemberUploadPhotoText: document.getElementById("btnAddMemberUploadPhotoText"),
    btnClearAddMemberAvatar: document.getElementById("btnClearAddMemberAvatar"),
    addMemberName: document.getElementById("addMemberName"),
    addMemberPromptPay: document.getElementById("addMemberPromptPay"),
    addMemberDec: document.getElementById("addMemberDec"),
    addMemberInc: document.getElementById("addMemberInc"),
    addMemberHeadcountVal: document.getElementById("addMemberHeadcountVal"),
    btnConfirmAddMember: document.getElementById("btnConfirmAddMember"),
    addMemberFromBookSection: document.getElementById("addMemberFromBookSection"),
    btnSheetAddAllBook: document.getElementById("btnSheetAddAllBook"),
    addMemberGroupChips: document.getElementById("addMemberGroupChips"),
    addMemberBookChips: document.getElementById("addMemberBookChips"),

    // Edit Member Sheet
    sheetEditMember: document.getElementById("sheetEditMember"),
    editMemberAvatarInput: document.getElementById("editMemberAvatarInput"),
    btnPickEditMemberAvatar: document.getElementById("btnPickEditMemberAvatar"),
    editMemberAvatar: document.getElementById("editMemberAvatar"),
    btnEditMemberUploadPhoto: document.getElementById("btnEditMemberUploadPhoto"),
    btnEditMemberUploadPhotoText: document.getElementById("btnEditMemberUploadPhotoText"),
    btnClearEditMemberAvatar: document.getElementById("btnClearEditMemberAvatar"),
    editMemberTitle: document.getElementById("editMemberTitle"),
    editMemberName: document.getElementById("editMemberName"),
    editMemberPromptPay: document.getElementById("editMemberPromptPay"),
    editMemberDec: document.getElementById("editMemberDec"),
    editMemberInc: document.getElementById("editMemberInc"),
    editMemberHeadcountVal: document.getElementById("editMemberHeadcountVal"),
    btnRemoveMember: document.getElementById("btnRemoveMember"),
    btnSaveMember: document.getElementById("btnSaveMember"),

    // Expense Editor Sheet
    sheetExpenseEditor: document.getElementById("sheetExpenseEditor"),
    expenseSheetTitle: document.getElementById("expenseSheetTitle"),
    expenseSheetSubtitle: document.getElementById("expenseSheetSubtitle"),
    expenseAuditStrip: document.getElementById("expenseAuditStrip"),
    expenseAuditAvatar: document.getElementById("expenseAuditAvatar"),
    expenseAuditLine: document.getElementById("expenseAuditLine"),
    expenseAuditSub: document.getElementById("expenseAuditSub"),
    expenseReadOnlyNotice: document.getElementById("expenseReadOnlyNotice"),
    expenseReadOnlyNoticeText: document.getElementById("expenseReadOnlyNoticeText"),
    expenseCategoryPresets: document.getElementById("expenseCategoryPresets"),
    expenseTitleInput: document.getElementById("expenseTitleInput"),
    expenseAmountInput: document.getElementById("expenseAmountInput"),
    btnAmountDone: document.getElementById("btnAmountDone"),
    expenseDateDisplay: document.getElementById("expenseDateDisplay"),
    expenseDateInput: document.getElementById("expenseDateInput"),
    expensePayerChips: document.getElementById("expensePayerChips"),
    expenseParticipantsLabel: document.getElementById("expenseParticipantsLabel"),
    btnSelectAllParticipants: document.getElementById("btnSelectAllParticipants"),
    btnClearParticipants: document.getElementById("btnClearParticipants"),
    expenseSplitModeTabs: document.getElementById("expenseSplitModeTabs"),
    expenseParticipantChips: document.getElementById("expenseParticipantChips"),
    expenseCustomSplitBox: document.getElementById("expenseCustomSplitBox"),
    customSplitHelpText: document.getElementById("customSplitHelpText"),
    btnClearCustomSplit: document.getElementById("btnClearCustomSplit"),
    btnSplitEvenly: document.getElementById("btnSplitEvenly"),
    customSplitInputsList: document.getElementById("customSplitInputsList"),
    customSplitSummary: document.getElementById("customSplitSummary"),
    expenseReceiptInput: document.getElementById("expenseReceiptInput"),
    btnAttachReceipt: document.getElementById("btnAttachReceipt"),
    btnAttachReceiptText: document.getElementById("btnAttachReceiptText"),
    expenseReceiptThumbWrap: document.getElementById("expenseReceiptThumbWrap"),
    expenseReceiptThumbImg: document.getElementById("expenseReceiptThumbImg"),
    btnRemoveReceipt: document.getElementById("btnRemoveReceipt"),
    expenseAddActions: document.getElementById("expenseAddActions"),
    btnSubmitNewExpense: document.getElementById("btnSubmitNewExpense"),
    expenseEditActions: document.getElementById("expenseEditActions"),
    btnDeleteEditingExpense: document.getElementById("btnDeleteEditingExpense"),
    btnUpdateEditingExpense: document.getElementById("btnUpdateEditingExpense"),

    // Image Preview Sheet
    sheetImagePreview: document.getElementById("sheetImagePreview"),
    optImgShowAllExpenses: document.getElementById("optImgShowAllExpenses"),
    optImgShowRecorder: document.getElementById("optImgShowRecorder"),
    optImgShowCategoryStats: document.getElementById("optImgShowCategoryStats"),
    imagePreviewLoading: document.getElementById("imagePreviewLoading"),
    summaryPreviewImg: document.getElementById("summaryPreviewImg"),
    btnDownloadSummaryImg: document.getElementById("btnDownloadSummaryImg"),
    btnShareSummaryImgNow: document.getElementById("btnShareSummaryImgNow"),

    // Friend Book Sheet
    sheetFriendBook: document.getElementById("sheetFriendBook"),
    friendBookTitle: document.getElementById("friendBookTitle"),
    friendBookSearch: document.getElementById("friendBookSearch"),
    btnClearFriendBookSearch: document.getElementById("btnClearFriendBookSearch"),
    friendBookGroupChips: document.getElementById("friendBookGroupChips"),
    friendBookActiveGroupBanner: document.getElementById("friendBookActiveGroupBanner"),
    friendBookActiveGroupTitle: document.getElementById("friendBookActiveGroupTitle"),
    btnRenameFriendGroup: document.getElementById("btnRenameFriendGroup"),
    btnDeleteFriendGroup: document.getElementById("btnDeleteFriendGroup"),
    btnPullActiveGroup: document.getElementById("btnPullActiveGroup"),
    btnPullActiveGroupText: document.getElementById("btnPullActiveGroupText"),
    friendBookAddRow: document.getElementById("friendBookAddRow"),
    friendBookAvatarInput: document.getElementById("friendBookAvatarInput"),
    btnPickFriendBookAvatar: document.getElementById("btnPickFriendBookAvatar"),
    friendBookAvatarPreview: document.getElementById("friendBookAvatarPreview"),
    friendBookNameFieldLabel: document.getElementById("friendBookNameFieldLabel"),
    friendBookNewName: document.getElementById("friendBookNewName"),
    friendBookNewPromptPay: document.getElementById("friendBookNewPromptPay"),
    btnCancelEditBookFriend: document.getElementById("btnCancelEditBookFriend"),
    btnAddFriendToBook: document.getElementById("btnAddFriendToBook"),
    btnAddFriendToBookIcon: document.getElementById("btnAddFriendToBookIcon"),
    friendBookEmpty: document.getElementById("friendBookEmpty"),
    friendBookEmptyTitle: document.getElementById("friendBookEmptyTitle"),
    friendBookEmptyMsg: document.getElementById("friendBookEmptyMsg"),
    friendBookList: document.getElementById("friendBookList"),

    // Cloud Trips Sheet
    sheetCloudTrips: document.getElementById("sheetCloudTrips"),
    cloudTripsTabShared: document.getElementById("cloudTripsTabShared"),
    cloudTripsTabSharedLabel: document.getElementById("cloudTripsTabSharedLabel"),
    cloudTripsTabPrivate: document.getElementById("cloudTripsTabPrivate"),
    cloudTripsTabPrivateLabel: document.getElementById("cloudTripsTabPrivateLabel"),
    cloudTripsLoading: document.getElementById("cloudTripsLoading"),
    cloudTripsEmpty: document.getElementById("cloudTripsEmpty"),
    cloudTripsEmptyIcon: document.getElementById("cloudTripsEmptyIcon"),
    cloudTripsEmptyTitle: document.getElementById("cloudTripsEmptyTitle"),
    cloudTripsEmptyMsg: document.getElementById("cloudTripsEmptyMsg"),
    cloudTripsList: document.getElementById("cloudTripsList"),
    btnLoadMoreCloudTrips: document.getElementById("btnLoadMoreCloudTrips"),

    // Read-Only Banner
    readOnlyBanner: document.getElementById("readOnlyBanner"),
    readOnlyBannerTitle: document.getElementById("readOnlyBannerTitle"),
    readOnlyBannerSub: document.getElementById("readOnlyBannerSub"),
    btnExitReadOnlyView: document.getElementById("btnExitReadOnlyView"),

    // Receipt & Confirm Dialogs
    dialogReceiptPreview: document.getElementById("dialogReceiptPreview"),
    receiptFullImg: document.getElementById("receiptFullImg"),
    btnCloseReceiptPreview: document.getElementById("btnCloseReceiptPreview"),

    dialogNewTripConfirm: document.getElementById("dialogNewTripConfirm"),
    btnCancelNewTrip: document.getElementById("btnCancelNewTrip"),
    btnConfirmNewTrip: document.getElementById("btnConfirmNewTrip"),

    // Share Trip Sheet
    sheetShareTrip: document.getElementById("sheetShareTrip"),
    shareTripSheetTitle: document.getElementById("shareTripSheetTitle"),
    shareTripSheetSubtitle: document.getElementById("shareTripSheetSubtitle"),
    shareStateSignIn: document.getElementById("shareStateSignIn"),
    btnShareSheetSignIn: document.getElementById("btnShareSheetSignIn"),
    shareStateSetup: document.getElementById("shareStateSetup"),
    btnCreateSharedTrip: document.getElementById("btnCreateSharedTrip"),
    btnCreateSharedTripText: document.getElementById("btnCreateSharedTripText"),
    shareStateActive: document.getElementById("shareStateActive"),
    shareToggleCard: document.getElementById("shareToggleCard"),
    shareToggleTitle: document.getElementById("shareToggleTitle"),
    shareToggleSub: document.getElementById("shareToggleSub"),
    toggleShareEnabled: document.getElementById("toggleShareEnabled"),
    shareInviteLinkSection: document.getElementById("shareInviteLinkSection"),
    shareInviteLinkInput: document.getElementById("shareInviteLinkInput"),
    btnCopyShareLink: document.getElementById("btnCopyShareLink"),
    btnNativeShareLink: document.getElementById("btnNativeShareLink"),
    btnRegenerateShareLink: document.getElementById("btnRegenerateShareLink"),
    shareCollaboratorsLabel: document.getElementById("shareCollaboratorsLabel"),
    shareCollaboratorsList: document.getElementById("shareCollaboratorsList"),
    btnLeaveSharedTrip: document.getElementById("btnLeaveSharedTrip"),
    btnSaveSharedAsLocalCopy: document.getElementById("btnSaveSharedAsLocalCopy"),
    shareReadOnlySection: document.getElementById("shareReadOnlySection"),
    readOnlyLinkActiveWrap: document.getElementById("readOnlyLinkActiveWrap"),
    readOnlyLinkInput: document.getElementById("readOnlyLinkInput"),
    btnCopyReadOnlyLink: document.getElementById("btnCopyReadOnlyLink"),
    btnNativeShareReadOnlyLink: document.getElementById("btnNativeShareReadOnlyLink"),
    btnDisableReadOnlyView: document.getElementById("btnDisableReadOnlyView"),
    btnPublishReadOnlyView: document.getElementById("btnPublishReadOnlyView"),
    btnPublishReadOnlyViewText: document.getElementById("btnPublishReadOnlyViewText"),

    // Join Shared Trip Dialog
    dialogJoinSharedTrip: document.getElementById("dialogJoinSharedTrip"),
    joinTripTitle: document.getElementById("joinTripTitle"),
    joinTripText: document.getElementById("joinTripText"),
    joinTripLoading: document.getElementById("joinTripLoading"),
    joinTripActions: document.getElementById("joinTripActions"),
    btnCancelJoinTrip: document.getElementById("btnCancelJoinTrip"),
    btnConfirmJoinTrip: document.getElementById("btnConfirmJoinTrip"),

    // Delete Expense Confirm Dialog
    dialogDeleteExpenseConfirm: document.getElementById("dialogDeleteExpenseConfirm"),
    deleteExpText: document.getElementById("deleteExpText"),
    btnCancelDeleteExp: document.getElementById("btnCancelDeleteExp"),
    btnConfirmDeleteExp: document.getElementById("btnConfirmDeleteExp"),

    // Reusable In-App Confirm Dialog
    dialogAppConfirm: document.getElementById("dialogAppConfirm"),
    appConfirmTitle: document.getElementById("appConfirmTitle"),
    appConfirmText: document.getElementById("appConfirmText"),
    btnCancelAppConfirm: document.getElementById("btnCancelAppConfirm"),
    btnOkAppConfirm: document.getElementById("btnOkAppConfirm"),

    // Reusable In-App Prompt Dialog
    dialogAppPrompt: document.getElementById("dialogAppPrompt"),
    appPromptTitle: document.getElementById("appPromptTitle"),
    appPromptText: document.getElementById("appPromptText"),
    appPromptFieldLabel: document.getElementById("appPromptFieldLabel"),
    appPromptInput: document.getElementById("appPromptInput"),
    btnCancelAppPrompt: document.getElementById("btnCancelAppPrompt"),
    btnOkAppPrompt: document.getElementById("btnOkAppPrompt"),

    // PromptPay QR Dialog
    dialogPromptPayQr: document.getElementById("dialogPromptPayQr"),
    ppQrReceiverName: document.getElementById("ppQrReceiverName"),
    ppQrReceiverId: document.getElementById("ppQrReceiverId"),
    ppQrAmount: document.getElementById("ppQrAmount"),
    ppQrCanvas: document.getElementById("ppQrCanvas"),
    ppQrPreviewImg: document.getElementById("ppQrPreviewImg"),
    ppQrHint: document.getElementById("ppQrHint"),
    btnCopyFromQr: document.getElementById("btnCopyFromQr"),
    btnDownloadQrPng: document.getElementById("btnDownloadQrPng"),
    btnClosePpQr: document.getElementById("btnClosePpQr"),

    settlementSlipInput: document.getElementById("settlementSlipInput"),

    snackbar: document.getElementById("snackbar"),
    snackbarText: document.getElementById("snackbarText"),
    snackbarUndoBtn: document.getElementById("snackbarUndoBtn")
  };

  // ============================================================================
  // 6. UI Utilities (Snackbar, Avatar DOM, Animated Total, Image Resize)
  // ============================================================================

  let snackbarTimer = null;
  let snackbarActionHandler = null;
  let appConfirmResolver = null;
  let appPromptResolver = null;

  function totalHeadcountOf(members = []) {
    return (members || []).reduce(
      (sum, m) => sum + Math.max(1, Number(m?.headcount) || 1),
      0
    );
  }

  function resolveAppConfirm(result) {
    if (dom.dialogAppConfirm) {
      dom.dialogAppConfirm.classList.add("hidden");
    }
    const resolve = appConfirmResolver;
    appConfirmResolver = null;
    if (typeof resolve === "function") {
      resolve(Boolean(result));
    }
  }

  function resolveAppPrompt(value) {
    if (dom.dialogAppPrompt) {
      dom.dialogAppPrompt.classList.add("hidden");
    }
    const resolve = appPromptResolver;
    appPromptResolver = null;
    if (typeof resolve === "function") {
      resolve(value);
    }
  }

  function showPromptDialog({
    title = tr("กรอกข้อมูล", "Enter value"),
    message = "",
    label = tr("ชื่อ", "Name"),
    placeholder = "",
    defaultValue = "",
    confirmText = tr("บันทึก", "Save"),
    cancelText = tr("ยกเลิก", "Cancel")
  } = {}) {
    if (
      !dom.dialogAppPrompt ||
      !dom.appPromptTitle ||
      !dom.appPromptText ||
      !dom.appPromptInput ||
      !dom.btnOkAppPrompt ||
      !dom.btnCancelAppPrompt
    ) {
      return Promise.resolve(window.prompt(message || title, defaultValue));
    }
    if (typeof appPromptResolver === "function") {
      appPromptResolver(null);
      appPromptResolver = null;
    }
    dom.appPromptTitle.textContent = title;
    dom.appPromptText.textContent = message;
    dom.appPromptText.classList.toggle("hidden", !message);
    if (dom.appPromptFieldLabel) dom.appPromptFieldLabel.textContent = label;
    dom.appPromptInput.value = defaultValue || "";
    dom.appPromptInput.placeholder = placeholder || "";
    dom.btnOkAppPrompt.textContent = confirmText;
    dom.btnCancelAppPrompt.textContent = cancelText;
    dom.btnOkAppPrompt.disabled = !dom.appPromptInput.value.trim();
    dom.dialogAppPrompt.classList.remove("hidden");
    setTimeout(() => {
      dom.appPromptInput?.focus();
      dom.appPromptInput?.select();
    }, 30);
    return new Promise((resolve) => {
      appPromptResolver = resolve;
    });
  }

  function showConfirmDialog({
    title = tr("ยืนยันการดำเนินการ", "Confirm action"),
    message = "",
    confirmText = tr("ยืนยัน", "Confirm"),
    cancelText = tr("ยกเลิก", "Cancel"),
    danger = true
  } = {}) {
    if (!dom.dialogAppConfirm || !dom.appConfirmTitle || !dom.appConfirmText || !dom.btnOkAppConfirm || !dom.btnCancelAppConfirm) {
      return Promise.resolve(window.confirm(message || title));
    }
    if (typeof appConfirmResolver === "function") {
      appConfirmResolver(false);
      appConfirmResolver = null;
    }
    dom.appConfirmTitle.textContent = title;
    dom.appConfirmText.textContent = message;
    dom.btnOkAppConfirm.textContent = confirmText;
    dom.btnCancelAppConfirm.textContent = cancelText;
    dom.btnOkAppConfirm.classList.toggle("btn-danger-solid", Boolean(danger));
    dom.btnOkAppConfirm.classList.toggle("btn-primary", !danger);
    dom.dialogAppConfirm.classList.remove("hidden");
    return new Promise((resolve) => {
      appConfirmResolver = resolve;
    });
  }
  function showMessage(msg, options = {}) {
    if (!msg) return;
    const { actionLabel = "", onAction = null, duration = 3200 } = options || {};
    if (dom.snackbarText) {
      dom.snackbarText.textContent = msg;
    } else {
      dom.snackbar.textContent = msg;
    }
    if (dom.snackbarUndoBtn) {
      if (actionLabel && typeof onAction === "function") {
        snackbarActionHandler = onAction;
        dom.snackbarUndoBtn.textContent = actionLabel;
        dom.snackbarUndoBtn.classList.remove("hidden");
        dom.snackbar.classList.add("has-action");
      } else {
        snackbarActionHandler = null;
        dom.snackbarUndoBtn.classList.add("hidden");
        dom.snackbar.classList.remove("has-action");
      }
    }
    dom.snackbar.classList.add("visible");
    if (snackbarTimer) clearTimeout(snackbarTimer);
    snackbarTimer = setTimeout(() => {
      dom.snackbar.classList.remove("visible");
      dom.snackbar.classList.remove("has-action");
      if (dom.snackbarUndoBtn) dom.snackbarUndoBtn.classList.add("hidden");
      if (dom.snackbarText) dom.snackbarText.textContent = "";
      snackbarActionHandler = null;
    }, duration);
  }

  /**
   * Renders either a circular profile photo (if avatarUrl is present)
   * or the gradient circle with prefix initial.
   */
  function applyAvatarStyle(el, name, avatarUrl = "") {
    if (!el) return;
    const color = avatarColorFor(name);
    const trimmedUrl = (avatarUrl || "").trim();

    if (trimmedUrl) {
      el.style.background = `linear-gradient(135deg, ${color} 0%, ${color}B8 100%)`;
      el.textContent = "";
      const img = document.createElement("img");
      img.className = "avatar-circle-img";
      img.src = trimmedUrl;
      img.alt = name || "";
      img.addEventListener("error", () => {
        el.innerHTML = "";
        el.style.background = `linear-gradient(135deg, ${color} 0%, ${color}B8 100%)`;
        el.textContent = initialOf(name);
      });
      el.appendChild(img);
    } else {
      el.innerHTML = "";
      el.style.background = `linear-gradient(135deg, ${color} 0%, ${color}B8 100%)`;
      el.textContent = initialOf(name);
    }
  }

  let displayedTotal = 0;
  let animFrameId = null;
  function animateHeroTotal(targetTotal) {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    const startTotal = displayedTotal;
    const diff = targetTotal - startTotal;
    if (Math.abs(diff) < 0.01) {
      displayedTotal = targetTotal;
      dom.heroTotalAmount.textContent = formatAmount(targetTotal);
      return;
    }
    const duration = 500;
    const startTime = performance.now();

    function step(now) {
      const t = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      displayedTotal = startTotal + diff * eased;
      dom.heroTotalAmount.textContent = formatAmount(
        t === 1 ? targetTotal : displayedTotal
      );
      if (t < 1) {
        animFrameId = requestAnimationFrame(step);
      }
    }
    animFrameId = requestAnimationFrame(step);
  }

  async function copyTextToClipboard(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showMessage(successMsg);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showMessage(successMsg);
    }
  }

  /** Center-crops and compresses a friend's profile photo to a 160x160 square JPEG Data URL */
  function compressAvatarFileToDataUrl(file, targetSize = 160, quality = 0.8) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const minSide = Math.min(img.width, img.height);
          const sx = Math.max(0, (img.width - minSide) / 2);
          const sy = Math.max(0, (img.height - minSide) / 2);
          const canvas = document.createElement("canvas");
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, targetSize, targetSize);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = reject;
        img.src = ev.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  const FIRESTORE_SAFE_DOC_BYTES = 900 * 1024; // ~900 KiB safety margin under Firestore's 1 MiB limit
  const MAX_INLINE_IMAGE_BYTES = 85 * 1024; // ~85 KB target data URL for inline receipt/slip fallback on free tier
  let storageUnavailableForSession = false;

  function estimateUtf8Bytes(value) {
    try {
      const json = typeof value === "string" ? value : JSON.stringify(value);
      if (typeof TextEncoder !== "undefined") {
        return new TextEncoder().encode(json).length;
      }
      return json.length * 2;
    } catch (_) {
      return 0;
    }
  }

  function isFatalStorageError(err) {
    const code = err && err.code ? String(err.code) : "";
    const msg = err && err.message ? String(err.message).toLowerCase() : "";
    return (
      code === "storage/bucket-not-found" ||
      code === "storage/project-not-found" ||
      code === "storage/quota-exceeded" ||
      msg.includes("402") ||
      msg.includes("billing") ||
      msg.includes("blaze")
    );
  }

  async function tryUploadImageToStorage(storagePath, dataUrl) {
    if (!storage || storageUnavailableForSession || !dataUrl) return null;
    try {
      const fileRef = storage.ref().child(storagePath);
      const uploadTask = fileRef
        .putString(dataUrl, "data_url")
        .then(() => fileRef.getDownloadURL());
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Storage timeout")), 3500)
      );
      return await Promise.race([uploadTask, timeoutPromise]);
    } catch (err) {
      if (isFatalStorageError(err)) {
        storageUnavailableForSession = true;
      }
      return null;
    }
  }

  function estimatePersonalTripBytes(members, expenses, settlementStatus) {
    return estimateUtf8Bytes({
      tripName: state.tripName || "",
      friendsData: serializeMembers(members || []),
      expensesData: (expenses || []).map((e) => ({
        id: e.id,
        title: e.title,
        amount: Number(e.amount || 0),
        payerId: e.payerId,
        participantIds: e.participantIds || [],
        splitMode: e.splitMode || "headcount",
        splitValues: e.splitValues || {},
        category: e.category || "",
        receiptUrl: normalizeReceiptDataUrl(e.receiptImageBase64)
      })),
      settlementStatus: settlementStatus || {}
    });
  }

  function estimateSharedTripMetaBytes(members, settlementStatus) {
    return estimateUtf8Bytes({
      tripName: state.tripName || "",
      friendsData: serializeMembers(members || []),
      settlementStatus: settlementStatus || {}
    });
  }

  function compressImageFileToDataUrl(
    file,
    maxWidth = 720,
    quality = 0.62,
    maxDataUrlBytes = MAX_INLINE_IMAGE_BYTES
  ) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const steps = [
            { width: maxWidth, q: quality },
            { width: Math.min(maxWidth, 640), q: 0.54 },
            { width: Math.min(maxWidth, 560), q: 0.46 },
            { width: Math.min(maxWidth, 480), q: 0.4 }
          ];
          const canvas = document.createElement("canvas");
          const ctx = canvas.getContext("2d");
          let result = "";
          for (const step of steps) {
            let w = img.width;
            let h = img.height;
            if (w > step.width) {
              h = Math.round((h * step.width) / w);
              w = step.width;
            }
            canvas.width = Math.max(1, w);
            canvas.height = Math.max(1, h);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            result = canvas.toDataURL("image/jpeg", step.q);
            if (!maxDataUrlBytes || result.length <= maxDataUrlBytes) {
              break;
            }
          }
          resolve(result);
        };
        img.onerror = reject;
        img.src = ev.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function normalizeReceiptDataUrl(raw) {
    if (!raw) return null;
    if (raw.startsWith("data:") || raw.startsWith("http")) return raw;
    return `data:image/jpeg;base64,${raw}`;
  }

  // ============================================================================
  // 7. State Mutation & Recalculation
  // ============================================================================

  function cancelCloudAutoSync() {
    if (cloudAutoSyncTimer) {
      clearTimeout(cloudAutoSyncTimer);
      cloudAutoSyncTimer = null;
    }
  }

  function scheduleCloudAutoSync() {
    if (state.isReadOnlyView) return;
    if (!state.currentUser || !db) return;
    if (isSharedTripActive() || !state.tripId) return;
    if (state.members.length === 0 && state.expenses.length === 0) return;

    cancelCloudAutoSync();
    if (dom.qaSaveLabel && !state.isLoadingCloud) {
      dom.qaSaveLabel.textContent = tr("กำลังซิงค์...", "Syncing...");
    }
    cloudAutoSyncTimer = setTimeout(() => {
      cloudAutoSyncTimer = null;
      saveTripToCloud({ silent: true });
    }, 700);
  }

  function recalculateState(options = {}) {
    const skipAutoSync = Boolean(options && options.skipAutoSync);
    const skipDraftSave = Boolean(options && options.skipDraftSave);
    const forceDraftSave = Boolean(options && options.forceDraftSave);
    state.balances = calculateBalances(state.members, state.expenses);
    state.settlements = calculateSettlements(state.balances);
    if (!skipDraftSave) {
      saveActiveDraft({ keepTimestamp: skipAutoSync, force: forceDraftSave });
    }
    renderAll();
    if (!skipAutoSync) {
      scheduleCloudAutoSync();
    }
  }

  function applyTheme() {
    if (state.isDarkMode) {
      document.documentElement.setAttribute("data-theme", "dark");
      dom.themeIcon.textContent = "light_mode";
      if (dom.homeThemeIcon) dom.homeThemeIcon.textContent = "light_mode";
      dom.metaThemeColor.setAttribute("content", "#131B29");
    } else {
      document.documentElement.removeAttribute("data-theme");
      dom.themeIcon.textContent = "dark_mode";
      if (dom.homeThemeIcon) dom.homeThemeIcon.textContent = "dark_mode";
      dom.metaThemeColor.setAttribute("content", "#1E1B4B");
    }
  }

  function updateQuickActionCounts() {
    if (dom.qaFriendBookLabel) {
      dom.qaFriendBookLabel.textContent =
        state.friendBook.length > 0
          ? tr(`สมุดเพื่อน (${state.friendBook.length})`, `Friends (${state.friendBook.length})`)
          : tr("สมุดเพื่อน", "Friends");
    }
    if (dom.homeFriendBookLabel) {
      dom.homeFriendBookLabel.textContent =
        state.friendBook.length > 0
          ? tr(`สมุดเพื่อน (${state.friendBook.length})`, `Friends (${state.friendBook.length})`)
          : tr("สมุดเพื่อน", "Friend Book");
    }
    if (dom.qaHistoryLabel) {
      const totalCloudCount = state.cloudTrips.length + state.sharedTrips.length;
      dom.qaHistoryLabel.textContent =
        state.currentUser && totalCloudCount > 0
          ? tr(`ประวัติ (${totalCloudCount})`, `History (${totalCloudCount})`)
          : tr("ประวัติ", "History");
    }
    if (!state.isLoadingCloud) {
      if (isSharedTripActive()) {
        dom.qaSaveLabel.textContent = tr("ซิงค์สดแล้ว", "Live Synced");
      } else {
        dom.qaSaveLabel.textContent = state.tripId
          ? tr("ซิงค์อัตโนมัติ", "Auto Sync")
          : tr("บันทึก Cloud", "Save Cloud");
      }
    }
    if (dom.btnOpenShareTripText) {
      dom.btnOpenShareTripText.textContent = isSharedTripActive()
        ? tr("จัดการสิทธิ์และลิงก์แชร์ทริป", "Manage Shared Trip & Invite Link")
        : tr("แชร์ทริปให้เพื่อนช่วยกรอก", "Share Trip with Friends");
    }
  }

  // ============================================================================
  // 8. Cloud Repository (Firestore & Storage Sync — Compat SDK)
  // ============================================================================

  async function saveSavedFriendsToCloud(friends) {
    if (!db || !state.currentUser) return;
    try {
      await db
        .collection("users")
        .doc(state.currentUser.uid)
        .set(
          {
            savedFriends: friends.map((f) => ({
              id: f.id,
              name: f.name,
              promptPay: f.promptPay || "",
              avatarUrl: f.avatarUrl || ""
            }))
          },
          { merge: true }
        );
    } catch (err) {
      console.warn("Sync savedFriends error:", err);
    }
  }

  async function saveFriendGroupsToCloud(groups) {
    if (!db || !state.currentUser) return;
    try {
      await db
        .collection("users")
        .doc(state.currentUser.uid)
        .set(
          {
            friendGroups: groups.map((g) => ({
              id: g.id,
              name: g.name,
              memberIds: Array.isArray(g.memberIds) ? g.memberIds : []
            }))
          },
          { merge: true }
        );
    } catch (err) {
      console.warn("Sync friendGroups error:", err);
    }
  }

  function setCloudLoading(loading) {
    state.isLoadingCloud = loading;
    dom.qaSaveCloud.disabled = loading;
    dom.qaSaveIcon.classList.toggle("hidden", loading);
    dom.qaSaveSpinner.classList.toggle("hidden", !loading);
    dom.qaSaveLabel.textContent = loading
      ? tr("กำลังบันทึก", "Saving")
      : state.tripId
      ? tr("อัปเดต Cloud", "Update Cloud")
      : tr("บันทึก Cloud", "Save Cloud");
  }

  async function saveTripToCloud(options = {}) {
    const silent = Boolean(options && options.silent);
    if (state.isReadOnlyView) return;
    if (!state.currentUser || !db) {
      if (!silent) showMessage(tr("กรุณาเข้าสู่ระบบด้วย Google ก่อนบันทึกทริป", "Please sign in with Google before saving."));
      return;
    }
    if (isSharedTripActive()) {
      if (silent) return;
      if (!canCurrentUserEditSharedTrip()) {
        showMessage(tr("ทริปนี้ถูกปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
        return;
      }
      setCloudLoading(true);
      try {
        await syncSharedTripMetaFields({
          tripName: (state.tripName || "").trim() || defaultTripName(),
          friendsData: serializeMembers(state.members)
        });
        await syncSharedTripTotals();
        showMessage(tr("☁️ ซิงค์ข้อมูลทริปแชร์เรียบร้อยแล้ว!", "☁️ Shared trip synced!"));
      } catch (err) {
        showMessage(tr(`ซิงค์ไม่สำเร็จ: ${err.message}`, `Sync failed: ${err.message}`));
      } finally {
        setCloudLoading(false);
      }
      return;
    }
    if (silent && !state.tripId) return;
    if (state.members.length === 0 && state.expenses.length === 0) {
      if (!silent) showMessage(tr("ยังไม่มีข้อมูลเพื่อนหรือค่าใช้จ่ายให้บันทึก", "Add friends or expenses before saving."));
      return;
    }
    const trimmedName = (state.tripName || "").trim();
    if (!trimmedName) {
      if (!silent) {
        showMessage(tr("ชื่อทริปว่างอยู่ กรุณากรอกชื่อทริปก่อนบันทึก", "Trip name is empty. Please enter a name first."));
        dom.tripNameInput.focus();
      }
      renderTripNameValidation();
      return;
    }

    cancelCloudAutoSync();
    if (!silent) setCloudLoading(true);
    try {
      const finalTripName = trimmedName;
      const totalAmount = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
      const summaryText = generateLineSummary(
        finalTripName,
        state.members,
        state.expenses,
        state.balances,
        state.settlements
      );

      const payload = {
        tripName: finalTripName,
        date: new Date().toLocaleString("th-TH"),
        updatedAtMs: Date.now(),
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp(),
        totalAmount,
        summaryText,
        friendsCount: state.members.length,
        expensesCount: state.expenses.length,
        settlementStatus: state.settlementStatus || {},
        ...(state.publicViewToken ? { publicViewToken: state.publicViewToken } : {}),
        friendsData: serializeMembers(state.members),
        expensesData: state.expenses.map((e) => ({
          id: e.id,
          createdAtMs: e.createdAtMs || e.dateMillis,
          dateMillis: e.dateMillis,
          date: toIsoDateString(e.dateMillis),
          title: e.title,
          amount: Number(e.amount || 0),
          payerId: e.payerId,
          participantIds: e.participantIds || [],
          splitMode:
            e.splitMode === "exact" || e.splitMode === "shares" ? e.splitMode : "headcount",
          splitValues:
            e.splitValues && typeof e.splitValues === "object" ? e.splitValues : {},
          category: e.category || "",
          receiptUrl: normalizeReceiptDataUrl(e.receiptImageBase64),
          createdByUid: e.createdByUid || "",
          createdByName: e.createdByName || "",
          createdByEmail: e.createdByEmail || "",
          createdByAvatar: e.createdByAvatar || "",
          updatedByUid: e.updatedByUid || "",
          updatedByName: e.updatedByName || "",
          updatedByAvatar: e.updatedByAvatar || "",
          updatedAtMs: e.updatedAtMs || 0
        }))
      };

      const approxBytes = estimateUtf8Bytes(payload);
      if (approxBytes > FIRESTORE_SAFE_DOC_BYTES) {
        if (dom.qaSaveLabel) dom.qaSaveLabel.textContent = tr("ขนาดเกิน 1 MB", "Over 1 MB");
        showMessage(
          tr(
            "ข้อมูลทริปนี้มีรูปแนบรวมกันใกล้เต็ม 1 MB (ขีดจำกัด Firestore ฟรี) กรุณาลบรูปสลิปเก่าบางรูปออก หรือเปิดโหมดแชร์ทริปเพื่อแยกเก็บรูป",
            "This trip's attached images are near Firestore's 1 MB free-tier document limit. Please remove some older slips or use Shared Trip mode."
          )
        );
        return;
      }

      const userTripsRef = db
        .collection("users")
        .doc(state.currentUser.uid)
        .collection("trips");

      if (state.tripId) {
        await userTripsRef.doc(state.tripId).set(payload, { merge: true });
        if (silent) {
          if (dom.qaSaveLabel) dom.qaSaveLabel.textContent = tr("ซิงค์แล้ว", "Synced");
        } else {
          showMessage(tr(`☁️ อัปเดต "${finalTripName}" สำเร็จ!`, `☁️ Updated "${finalTripName}"!`));
        }
      } else {
        payload.createdAt = window.firebase.firestore.FieldValue.serverTimestamp();
        const newDoc = await userTripsRef.add(payload);
        state.tripId = newDoc.id;
        saveActiveDraft();
        updateQuickActionCounts();
        if (!silent) {
          showMessage(tr(`☁️ บันทึก "${finalTripName}" เป็นทริปใหม่เรียบร้อย!`, `☁️ Saved "${finalTripName}" as a new trip!`));
        }
      }
    } catch (err) {
      if (silent) {
        if (dom.qaSaveLabel) dom.qaSaveLabel.textContent = tr("ซิงค์ไม่สำเร็จ", "Sync failed");
        console.warn("Cloud auto-sync error:", err);
      } else {
        showMessage(tr(`เกิดข้อผิดพลาดในการบันทึก: ${err.message}`, `Failed to save: ${err.message}`));
      }
    } finally {
      if (!silent) setCloudLoading(false);
    }
  }

  const CLOUD_TRIPS_PAGE_SIZE = 25;

  function getAllLoadedCloudTrips() {
    const map = new Map();
    for (const t of state.olderCloudTrips) {
      map.set(t.id, t);
    }
    for (const t of state.cloudTrips) {
      map.set(t.id, t);
    }
    return Array.from(map.values());
  }

  async function loadCloudTrips() {
    if (!state.currentUser || !db) {
      showMessage(tr("กรุณาเข้าสู่ระบบด้วย Google ก่อนดูประวัติ", "Please sign in with Google to view history."));
      return;
    }
    if (state.cloudTrips.length > 0 || state.sharedTrips.length > 0) {
      renderCloudTripsList();
      return;
    }

    dom.cloudTripsLoading.classList.remove("hidden");
    dom.cloudTripsEmpty.classList.add("hidden");
    dom.cloudTripsList.classList.add("hidden");

    try {
      const snap = await db
        .collection("users")
        .doc(state.currentUser.uid)
        .collection("trips")
        .orderBy("createdAt", "desc")
        .limit(CLOUD_TRIPS_PAGE_SIZE)
        .get();

      const loaded = [];
      snap.forEach((docSnap) => {
        loaded.push(normalizeCloudTripDoc(docSnap.id, docSnap.data() || {}));
      });
      state.cloudTrips = loaded;
      state.olderCloudTrips = [];
      state.hasMoreCloudTrips = snap.docs.length >= CLOUD_TRIPS_PAGE_SIZE;
      state.lastCloudTripDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      updateQuickActionCounts();
      renderCloudTripsList();
    } catch (err) {
      dom.cloudTripsLoading.classList.add("hidden");
      showMessage(tr(`โหลดประวัติไม่สำเร็จ: ${err.message}`, `Failed to load history: ${err.message}`));
    }
  }

  async function loadMoreCloudTrips() {
    if (!state.currentUser || !db || !state.lastCloudTripDoc || !state.hasMoreCloudTrips) return;
    if (dom.btnLoadMoreCloudTrips) dom.btnLoadMoreCloudTrips.disabled = true;
    try {
      const snap = await db
        .collection("users")
        .doc(state.currentUser.uid)
        .collection("trips")
        .orderBy("createdAt", "desc")
        .startAfter(state.lastCloudTripDoc)
        .limit(CLOUD_TRIPS_PAGE_SIZE)
        .get();

      const existingIds = new Set(getAllLoadedCloudTrips().map((t) => t.id));
      const added = [];
      snap.forEach((docSnap) => {
        if (!existingIds.has(docSnap.id)) {
          added.push(normalizeCloudTripDoc(docSnap.id, docSnap.data() || {}));
        }
      });
      state.olderCloudTrips = [...state.olderCloudTrips, ...added];
      state.hasMoreCloudTrips = snap.docs.length >= CLOUD_TRIPS_PAGE_SIZE;
      state.lastCloudTripDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : state.lastCloudTripDoc;
      renderCloudTripsList();
    } catch (err) {
      showMessage(tr(`โหลดทริปเก่าไม่สำเร็จ: ${err.message}`, `Failed to load older trips: ${err.message}`));
    } finally {
      if (dom.btnLoadMoreCloudTrips) dom.btnLoadMoreCloudTrips.disabled = false;
    }
  }

  async function deleteCloudTrip(tripId) {
    if (!state.currentUser || !db) return;
    const targetTrip = getAllLoadedCloudTrips().find((t) => t.id === tripId);
    const confirmed = await showConfirmDialog({
      title: tr("ยืนยันการลบทริป?", "Delete this trip?"),
      message: targetTrip?.tripName
        ? tr(
            `คุณต้องการลบทริปส่วนตัว "${targetTrip.tripName}" ออกจากประวัติบน Cloud หรือไม่? (ไม่สามารถกู้คืนได้)`,
            `Permanently delete personal trip "${targetTrip.tripName}" from Cloud history?`
          )
        : tr(
            "คุณต้องการลบประวัตินี้หรือไม่? (ไม่สามารถกู้คืนได้)",
            "Delete this trip from history? This cannot be undone."
          ),
      confirmText: tr("ลบทริป", "Delete trip"),
      danger: true
    });
    if (!confirmed) return;
    try {
      await db
        .collection("users")
        .doc(state.currentUser.uid)
        .collection("trips")
        .doc(tripId)
        .delete();

      state.cloudTrips = state.cloudTrips.filter((t) => t.id !== tripId);
      state.olderCloudTrips = state.olderCloudTrips.filter((t) => t.id !== tripId);
      if (state.tripId === tripId) {
        cancelCloudAutoSync();
        state.tripId = "";
        state.publicViewToken = "";
        state.tripName = defaultTripName();
        state.members = [];
        state.expenses = [];
        state.settlementStatus = {};
        if (dom.tripNameInput) dom.tripNameInput.value = state.tripName;
        recalculateState({ skipAutoSync: true, forceDraftSave: true });
      }
      updateQuickActionCounts();
      renderCloudTripsList();
      if (state.showHomeView) renderHomeView();
      showMessage(tr("ลบประวัติเรียบร้อยแล้ว", "Trip deleted from history."));
    } catch (err) {
      showMessage(tr(`ไม่สามารถลบได้: ${err.message}`, `Could not delete: ${err.message}`));
    }
  }

  // ============================================================================
  // 8.5 Shared Collaborative Trips (sharedTrips + expenses subcollection)
  // ============================================================================

  function serializeMembers(members = []) {
    return members.map((m) => ({
      id: m.id,
      name: m.name,
      promptPay: m.promptPay || "",
      headcount: Math.max(1, Number(m.headcount) || 1),
      avatarUrl: m.avatarUrl || ""
    }));
  }

  function getCurrentUserMeta() {
    const u = state.currentUser;
    if (!u) {
      return { uid: "", name: "", email: "", avatarUrl: "" };
    }
    const name = (u.displayName || "").trim() || (u.email || "").split("@")[0] || tr("ผู้ใช้", "User");
    return {
      uid: u.uid,
      name,
      email: u.email || "",
      avatarUrl: u.photoURL || ""
    };
  }

  function generateInviteToken() {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    }
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  }

  function buildShareInviteUrl(tripId, token) {
    const base =
      window.location.protocol === "file:"
        ? `${window.location.pathname}`
        : `${window.location.origin}${window.location.pathname}`;
    return `${base}?sharedTrip=${encodeURIComponent(tripId)}&invite=${encodeURIComponent(token)}`;
  }

  function buildPublicViewUrl(token) {
    const base =
      window.location.protocol === "file:"
        ? `${window.location.pathname}`
        : `${window.location.origin}${window.location.pathname}`;
    return `${base}?view=${encodeURIComponent(token)}`;
  }

  function isSharedTripActive() {
    return Boolean(state.sharedTripId && state.sharedTripMeta);
  }

  function isCurrentUserTripOwner() {
    if (state.isReadOnlyView) return false;
    if (!isSharedTripActive()) return true;
    return Boolean(
      state.currentUser && state.sharedTripMeta.ownerUid === state.currentUser.uid
    );
  }

  function canCurrentUserEditSharedTrip() {
    if (state.isReadOnlyView) return false;
    if (!isSharedTripActive()) return true;
    if (!state.currentUser) return false;
    if (isCurrentUserTripOwner()) return true;
    return Boolean(
      state.sharedTripMeta.shareEnabled &&
        (state.sharedTripMeta.allowedUids || []).includes(state.currentUser.uid)
    );
  }

  function canCurrentUserEditExpense(expense) {
    if (state.isReadOnlyView) return false;
    if (!expense) return canCurrentUserEditSharedTrip();
    if (!isSharedTripActive()) return true;
    if (!state.currentUser) return false;
    if (isCurrentUserTripOwner()) return true;
    return Boolean(
      canCurrentUserEditSharedTrip() && expense.createdByUid === state.currentUser.uid
    );
  }

  function detachSharedTripListeners() {
    if (unsubscribeSharedTrip) {
      unsubscribeSharedTrip();
      unsubscribeSharedTrip = null;
    }
    if (unsubscribeSharedExpenses) {
      unsubscribeSharedExpenses();
      unsubscribeSharedExpenses = null;
    }
    if (sharedTripNameSyncTimer) {
      clearTimeout(sharedTripNameSyncTimer);
      sharedTripNameSyncTimer = null;
    }
  }

  function exitSharedTripMode(clearData = false) {
    detachSharedTripListeners();
    state.sharedTripId = "";
    state.sharedTripMeta = null;
    if (clearData) {
      cancelCloudAutoSync();
      state.tripId = "";
      state.publicViewToken = "";
      state.tripName = defaultTripName();
      state.members = [];
      state.expenses = [];
      state.settlementStatus = {};
      state.expenseSearch = "";
      state.expenseFilter = "all";
      if (dom.expenseSearchInput) dom.expenseSearchInput.value = "";
      if (dom.btnClearExpenseSearch) dom.btnClearExpenseSearch.classList.add("hidden");
      dom.tripNameInput.value = state.tripName;
    }
    recalculateState({ skipAutoSync: true, forceDraftSave: Boolean(clearData) });
  }

  function attachSharedTripListeners(tripId) {
    if (!db || !state.currentUser || !tripId) return;
    detachSharedTripListeners();

    const tripRef = db.collection("sharedTrips").doc(tripId);
    const expensesRef = tripRef.collection("expenses");

    unsubscribeSharedTrip = tripRef.onSnapshot(
      (docSnap) => {
        if (!docSnap.exists) {
          showMessage(tr("ทริปที่แชร์นี้ถูกลบแล้ว", "This shared trip was deleted."));
          exitSharedTripMode(true);
          return;
        }
        const data = docSnap.data() || {};
        const normalized = normalizeSharedTripDoc(docSnap.id, data);
        if (
          state.currentUser &&
          !(normalized.allowedUids || []).includes(state.currentUser.uid)
        ) {
          showMessage(tr("คุณไม่มีสิทธิ์เข้าถึงทริปที่แชร์นี้แล้ว", "You no longer have access to this shared trip."));
          exitSharedTripMode(true);
          return;
        }

        state.sharedTripId = tripId;
        state.publicViewToken = normalized.publicViewToken || "";
        state.sharedTripMeta = {
          ownerUid: normalized.ownerUid,
          ownerName: normalized.ownerName,
          ownerEmail: normalized.ownerEmail,
          ownerAvatar: normalized.ownerAvatar,
          inviteToken: normalized.inviteToken,
          shareEnabled: normalized.shareEnabled,
          allowedUids: normalized.allowedUids,
          collaborators: normalized.collaborators
        };
        if (document.activeElement !== dom.tripNameInput) {
          state.tripName = normalized.tripName;
        }
        state.members = normalized.members;
        state.settlementStatus = normalized.settlementStatus || {};
        recalculateState();

        if (!dom.sheetShareTrip.classList.contains("hidden")) {
          renderShareTripSheet();
        }
      },
      (err) => {
        console.warn("Shared trip doc listener warning:", err);
        if (err.code === "permission-denied") {
          showMessage(
            tr(
              "ไม่มีสิทธิ์เข้าถึงทริปที่แชร์นี้ (กรุณาตรวจสอบลิงก์หรือ Firestore Rules)",
              "Permission denied for this shared trip (check your invite link or Firestore Rules)."
            )
          );
          exitSharedTripMode(false);
        }
      }
    );

    unsubscribeSharedExpenses = expensesRef
      .orderBy("createdAtMs", "asc")
      .onSnapshot(
        (snapshot) => {
          const loaded = [];
          snapshot.forEach((docSnap) => {
            loaded.push(normalizeExpenseDoc(docSnap.id, docSnap.data() || {}));
          });
          state.expenses = loaded;
          recalculateState();
        },
        (err) => {
          console.warn("Shared expenses listener warning:", err);
        }
      );
  }

  async function syncSharedTripMetaFields(partial) {
    if (!db || !state.sharedTripId || !state.currentUser) return;
    await db
      .collection("sharedTrips")
      .doc(state.sharedTripId)
      .update({
        ...partial,
        updatedAtMs: Date.now(),
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
      });
  }

  async function syncSharedTripTotals() {
    if (!db || !state.sharedTripId || !state.currentUser) return;
    const totalAmount = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    await db
      .collection("sharedTrips")
      .doc(state.sharedTripId)
      .update({
        totalAmount,
        expensesCount: state.expenses.length,
        date: new Date().toLocaleString("th-TH"),
        updatedAtMs: Date.now(),
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
      });
  }

  async function saveSharedExpenseToCloud(expense, isNew) {
    if (!db || !state.sharedTripId || !state.currentUser) return;
    const docRef = db
      .collection("sharedTrips")
      .doc(state.sharedTripId)
      .collection("expenses")
      .doc(expense.id);

    const payload = {
      id: expense.id,
      title: expense.title,
      amount: Number(expense.amount || 0),
      dateMillis: expense.dateMillis,
      date: toIsoDateString(expense.dateMillis),
      payerId: expense.payerId,
      participantIds: expense.participantIds || [],
      splitMode:
        expense.splitMode === "exact" || expense.splitMode === "shares"
          ? expense.splitMode
          : "headcount",
      splitValues:
        expense.splitValues && typeof expense.splitValues === "object"
          ? expense.splitValues
          : {},
      category: expense.category || "",
      receiptUrl: normalizeReceiptDataUrl(expense.receiptImageBase64),
      createdByUid: expense.createdByUid || "",
      createdByName: expense.createdByName || "",
      createdByEmail: expense.createdByEmail || "",
      createdByAvatar: expense.createdByAvatar || "",
      createdAtMs: expense.createdAtMs || Date.now(),
      updatedByUid: expense.updatedByUid || "",
      updatedByName: expense.updatedByName || "",
      updatedByAvatar: expense.updatedByAvatar || "",
      updatedAtMs: expense.updatedAtMs || Date.now(),
      updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
    };

    if (estimateUtf8Bytes(payload) > FIRESTORE_SAFE_DOC_BYTES) {
      showMessage(
        tr(
          "รูปสลิปของรายการนี้มีขนาดใหญ่เกินขีดจำกัด Firestore (1 MB) กรุณาเลือกรูปใหม่หรือบันทึกโดยไม่แนบสลิป",
          "This receipt exceeds Firestore's 1 MB limit. Please choose a smaller image or save without a receipt."
        )
      );
      throw new Error("Expense document exceeds safe Firestore size limit");
    }

    if (isNew) {
      payload.createdAt = window.firebase.firestore.FieldValue.serverTimestamp();
      await docRef.set(payload);
    } else {
      await docRef.set(payload, { merge: true });
    }
    await syncSharedTripTotals();
  }

  async function deleteSharedExpenseFromCloud(expenseId) {
    if (!db || !state.sharedTripId || !state.currentUser) return;
    await db
      .collection("sharedTrips")
      .doc(state.sharedTripId)
      .collection("expenses")
      .doc(expenseId)
      .delete();
    await syncSharedTripTotals();
  }

  async function createSharedTripFromCurrent() {
    if (!db || !state.currentUser) {
      showMessage(tr("กรุณาเข้าสู่ระบบด้วย Google ก่อนแชร์ทริป", "Please sign in with Google before sharing a trip."));
      return;
    }

    dom.btnCreateSharedTrip.disabled = true;
    dom.btnCreateSharedTripText.textContent = tr("กำลังสร้างลิงก์แชร์...", "Creating invite link...");
    try {
      const me = getCurrentUserMeta();
      const inviteToken = generateInviteToken();
      const finalTripName = (state.tripName || "").trim() || defaultTripName();
      const totalAmount = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
      const nowMs = Date.now();
      const previousPrivateTripId = state.tripId || "";
      const carriedPublicToken = state.publicViewToken || "";

      const tripRef = db.collection("sharedTrips").doc();

      // Step 1: Write parent sharedTrips document FIRST so Firestore Security Rules'
      // get(/sharedTrips/{tripId}) finds ownerUid == request.auth.uid when creating expenses.
      await tripRef.set({
        tripName: finalTripName,
        date: new Date().toLocaleString("th-TH"),
        ownerUid: me.uid,
        ownerName: me.name,
        ownerEmail: me.email,
        ownerAvatar: me.avatarUrl,
        inviteToken,
        shareEnabled: true,
        allowedUids: [me.uid],
        collaborators: {
          [me.uid]: {
            uid: me.uid,
            name: me.name,
            email: me.email,
            avatarUrl: me.avatarUrl,
            role: "owner",
            joinedAtMs: nowMs
          }
        },
        friendsData: serializeMembers(state.members),
        settlementStatus: state.settlementStatus || {},
        ...(carriedPublicToken ? { publicViewToken: carriedPublicToken } : {}),
        totalAmount,
        expensesCount: state.expenses.length,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        createdAt: window.firebase.firestore.FieldValue.serverTimestamp(),
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
      });

      // Step 2: Now write expenses subcollection in chunked batches (max 450 docs/batch).
      const BATCH_LIMIT = 450;
      for (let offset = 0; offset < state.expenses.length; offset += BATCH_LIMIT) {
        const expBatch = db.batch();
        const chunk = state.expenses.slice(offset, offset + BATCH_LIMIT);
        chunk.forEach((exp) => {
          const expRef = tripRef.collection("expenses").doc(exp.id);
          const expPayload = {
            id: exp.id,
            title: exp.title,
            amount: Number(exp.amount || 0),
            dateMillis: exp.dateMillis,
            date: toIsoDateString(exp.dateMillis),
            payerId: exp.payerId,
            participantIds: exp.participantIds || [],
            splitMode:
              exp.splitMode === "exact" || exp.splitMode === "shares"
                ? exp.splitMode
                : "headcount",
            splitValues:
              exp.splitValues && typeof exp.splitValues === "object"
                ? exp.splitValues
                : {},
            category: exp.category || "",
            receiptUrl: normalizeReceiptDataUrl(exp.receiptImageBase64),
            createdByUid: me.uid,
            createdByName: exp.createdByName || me.name,
            createdByEmail: exp.createdByEmail || me.email,
            createdByAvatar: exp.createdByAvatar || me.avatarUrl,
            createdAtMs: exp.createdAtMs || exp.dateMillis || nowMs,
            createdAt: window.firebase.firestore.FieldValue.serverTimestamp(),
            updatedAtMs: nowMs,
            updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
          };
          if (estimateUtf8Bytes(expPayload) > FIRESTORE_SAFE_DOC_BYTES) {
            expPayload.receiptUrl = null;
          }
          expBatch.set(expRef, expPayload);
        });
        await expBatch.commit();
      }

      state.tripId = "";
      state.sharedTripId = tripRef.id;
      state.publicViewToken = carriedPublicToken;
      state.sharedTripMeta = {
        ownerUid: me.uid,
        ownerName: me.name,
        ownerEmail: me.email,
        ownerAvatar: me.avatarUrl,
        inviteToken,
        shareEnabled: true,
        allowedUids: [me.uid],
        collaborators: {
          [me.uid]: {
            uid: me.uid,
            name: me.name,
            email: me.email,
            avatarUrl: me.avatarUrl,
            role: "owner",
            joinedAtMs: nowMs
          }
        }
      };

      // Step 3: Remove the old personal Cloud copy ONLY after the shared trip
      // and all expenses were written successfully, preventing duplicate trips.
      let privateCleanupWarning = "";
      if (previousPrivateTripId) {
        try {
          await db
            .collection("users")
            .doc(me.uid)
            .collection("trips")
            .doc(previousPrivateTripId)
            .delete();
          state.cloudTrips = state.cloudTrips.filter((t) => t.id !== previousPrivateTripId);
          state.olderCloudTrips = state.olderCloudTrips.filter((t) => t.id !== previousPrivateTripId);
        } catch (delErr) {
          console.warn("Could not remove promoted private trip copy:", delErr);
          privateCleanupWarning = tr(
            " (แต่ลบสำเนาส่วนตัวเดิมไม่สำเร็จ ลบได้เองในหน้าประวัติ)",
            " (old personal copy could not be removed automatically)"
          );
        }
      }

      saveActiveDraft();
      attachSharedTripListeners(tripRef.id);
      renderShareTripSheet();
      renderSharedTripBanner();
      if (!dom.sheetCloudTrips.classList.contains("hidden")) {
        renderCloudTripsList();
      }
      updateQuickActionCounts();
      showMessage(
        tr(
          `🎉 ย้ายเป็นทริปแชร์และสร้างลิงก์เชิญเรียบร้อย!${privateCleanupWarning}`,
          `🎉 Converted to shared trip and invite link created!${privateCleanupWarning}`
        )
      );
    } catch (err) {
      showMessage(tr(`ไม่สามารถสร้างลิงก์แชร์ได้: ${err.message}`, `Failed to create invite link: ${err.message}`));
    } finally {
      dom.btnCreateSharedTrip.disabled = false;
      dom.btnCreateSharedTripText.textContent = tr("เปิดแชร์ทริปและสร้างลิงก์เชิญ", "Enable Sharing & Create Link");
    }
  }

  function showJoinSharedTripDialog(mode = "signin", errorText = "") {
    if (!dom.dialogJoinSharedTrip) return;
    const isJoining = mode === "joining";
    const isError = mode === "error";

    dom.joinTripLoading.classList.toggle("hidden", !isJoining);
    dom.joinTripActions.classList.toggle("hidden", isJoining);
    dom.btnConfirmJoinTrip.classList.toggle("hidden", isError);

    if (isJoining) {
      dom.joinTripTitle.textContent = tr("กำลังเข้าร่วมทริป...", "Joining trip...");
      dom.joinTripText.textContent = tr("โปรดรอสักครู่ ระบบกำลังยืนยันสิทธิ์ของคุณ", "Please wait while we verify your access.");
    } else if (isError) {
      dom.joinTripTitle.textContent = tr("ไม่สามารถเข้าร่วมทริปได้", "Unable to join trip");
      dom.joinTripText.textContent =
        errorText ||
        tr(
          "ลิงก์เชิญอาจถูกปิดรับการแก้ไข หมดอายุ หรือไม่มีสิทธิ์เข้าถึง",
          "The invite link may be disabled, expired, or invalid."
        );
    } else {
      dom.joinTripTitle.textContent = tr("เข้าร่วมทริปที่แชร์", "Join Shared Trip");
      dom.joinTripText.textContent = tr(
        "คุณได้รับเชิญให้ร่วมบันทึกค่าใช้จ่ายในทริปนี้ กรุณาเข้าสู่ระบบด้วย Google เพื่อยืนยันสิทธิ์และให้ระบบระบุชื่อผู้บันทึกรายการ",
        "You've been invited to collaborate on this trip. Please sign in with Google to verify access and track who added each expense."
      );
    }

    dom.dialogJoinSharedTrip.classList.remove("hidden");
  }

  async function processPendingJoinSharedTrip() {
    if (!state.pendingJoin || !state.currentUser || !db || isJoiningSharedTrip) return;
    const { tripId, token } = state.pendingJoin;
    isJoiningSharedTrip = true;
    showJoinSharedTripDialog("joining");

    try {
      const tripRef = db.collection("sharedTrips").doc(tripId);
      let alreadyMember = false;
      try {
        const snap = await tripRef.get();
        if (snap.exists) {
          alreadyMember = true;
        }
      } catch (readErr) {
        if (readErr.code !== "permission-denied") {
          throw readErr;
        }
      }

      if (!alreadyMember) {
        const me = getCurrentUserMeta();
        await tripRef.update({
          allowedUids: window.firebase.firestore.FieldValue.arrayUnion(me.uid),
          [`collaborators.${me.uid}`]: {
            uid: me.uid,
            name: me.name,
            email: me.email,
            avatarUrl: me.avatarUrl,
            role: "editor",
            joinedAtMs: Date.now()
          },
          lastJoinToken: token,
          updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      }

      clearJoinParamsFromUrl();
      state.pendingJoin = null;
      state.tripId = "";
      state.sharedTripId = tripId;
      saveActiveDraft();
      dom.dialogJoinSharedTrip.classList.add("hidden");
      setView(false);
      attachSharedTripListeners(tripId);
      showMessage(tr("✅ เข้าร่วมทริปที่แชร์เรียบร้อยแล้ว!", "✅ Joined shared trip!"));
    } catch (err) {
      console.warn("Join shared trip error:", err);
      const msg =
        err.code === "permission-denied"
          ? tr(
              "ไม่สามารถเข้าร่วมได้ ลิงก์เชิญอาจถูกปิด รีเซ็ตใหม่แล้ว หรือยังไม่ได้ตั้งค่า Firestore Security Rules",
              "Cannot join. The invite link may be disabled, reset, or blocked by Firestore Security Rules."
            )
          : tr(`ไม่สามารถเข้าร่วมทริปได้: ${err.message}`, `Could not join trip: ${err.message}`);
      showJoinSharedTripDialog("error", msg);
      clearJoinParamsFromUrl();
      state.pendingJoin = null;
    } finally {
      isJoiningSharedTrip = false;
    }
  }

  async function toggleSharedTripEnabled(enabled) {
    if (!isSharedTripActive() || !isCurrentUserTripOwner() || !db) return;
    try {
      await syncSharedTripMetaFields({ shareEnabled: Boolean(enabled) });
      showMessage(
        enabled
          ? tr("เปิดให้เพื่อนเข้าร่วมและช่วยกรอกค่าใช้จ่ายแล้ว", "Friends can now join and add expenses.")
          : tr("ปิดรับการแก้ไขจากเพื่อนชั่วคราวแล้ว", "Collaborator editing has been paused.")
      );
    } catch (err) {
      showMessage(tr(`อัปเดตสถานะไม่สำเร็จ: ${err.message}`, `Failed to update status: ${err.message}`));
      dom.toggleShareEnabled.checked = Boolean(state.sharedTripMeta?.shareEnabled);
    }
  }

  async function regenerateSharedTripToken() {
    if (!isSharedTripActive() || !isCurrentUserTripOwner() || !db) return;
    const confirmed = await showConfirmDialog({
      title: tr("รีเซ็ตลิงก์เชิญใหม่?", "Reset invite link?"),
      message: tr(
        "ลิงก์เดิมจะใช้เข้าร่วมไม่ได้อีก แต่เพื่อนที่เข้าร่วมแล้วจะยังมีสิทธิ์อยู่จนกว่าจะถูกลบ",
        "The old link will stop working, while existing collaborators keep access until removed."
      ),
      confirmText: tr("รีเซ็ตลิงก์", "Reset link"),
      danger: false
    });
    if (!confirmed) {
      return;
    }
    try {
      const newToken = generateInviteToken();
      await syncSharedTripMetaFields({ inviteToken: newToken });
      showMessage(tr("รีเซ็ตลิงก์เชิญใหม่เรียบร้อยแล้ว", "Invite link has been reset."));
    } catch (err) {
      showMessage(tr(`รีเซ็ตลิงก์ไม่สำเร็จ: ${err.message}`, `Failed to reset link: ${err.message}`));
    }
  }

  async function removeCollaboratorFromSharedTrip(targetUid, targetName) {
    if (!isSharedTripActive() || !isCurrentUserTripOwner() || !db) return;
    if (targetUid === state.currentUser?.uid) return;
    const confirmed = await showConfirmDialog({
      title: tr("ถอนสิทธิ์ผู้ร่วมกรอก?", "Remove collaborator?"),
      message: tr(
        `ต้องการถอนสิทธิ์ของ "${targetName}" ออกจากทริปนี้หรือไม่?`,
        `Remove "${targetName}" from this shared trip?`
      ),
      confirmText: tr("ถอนสิทธิ์", "Remove"),
      danger: true
    });
    if (!confirmed) {
      return;
    }
    try {
      await db
        .collection("sharedTrips")
        .doc(state.sharedTripId)
        .update({
          allowedUids: window.firebase.firestore.FieldValue.arrayRemove(targetUid),
          [`collaborators.${targetUid}`]:
            window.firebase.firestore.FieldValue.delete(),
          updatedAtMs: Date.now(),
          updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      showMessage(tr(`ลบสิทธิ์ของ "${targetName}" เรียบร้อยแล้ว`, `Removed "${targetName}" from trip.`));
    } catch (err) {
      showMessage(tr(`ไม่สามารถลบสิทธิ์ได้: ${err.message}`, `Could not remove access: ${err.message}`));
    }
  }

  async function leaveCurrentSharedTrip() {
    if (!isSharedTripActive() || isCurrentUserTripOwner() || !db || !state.currentUser) {
      return;
    }
    const confirmed = await showConfirmDialog({
      title: tr("ออกจากทริปที่แชร์?", "Leave shared trip?"),
      message: tr(
        "ต้องการออกจากทริปที่แชร์นี้หรือไม่? หากต้องการกลับมาแก้ไขจะต้องขอลิงก์เชิญใหม่",
        "Leave this shared trip? You'll need a new invite link to rejoin."
      ),
      confirmText: tr("ออกจากทริป", "Leave trip"),
      danger: true
    });
    if (!confirmed) return;
    const myUid = state.currentUser.uid;
    const tripId = state.sharedTripId;
    try {
      await db
        .collection("sharedTrips")
        .doc(tripId)
        .update({
          allowedUids: window.firebase.firestore.FieldValue.arrayRemove(myUid),
          [`collaborators.${myUid}`]: window.firebase.firestore.FieldValue.delete(),
          updatedAtMs: Date.now(),
          updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      dom.sheetShareTrip.classList.add("hidden");
      exitSharedTripMode(true);
      showMessage(tr("ออกจากทริปที่แชร์เรียบร้อยแล้ว", "Left the shared trip."));
    } catch (err) {
      showMessage(tr(`ไม่สามารถออกจากทริปได้: ${err.message}`, `Could not leave trip: ${err.message}`));
    }
  }

  async function deleteSharedTrip(tripId) {
    if (!state.currentUser || !db) return;
    const targetTrip = state.sharedTrips.find((t) => t.id === tripId);
    const confirmed = await showConfirmDialog({
      title: tr("ยืนยันการลบทริปที่แชร์?", "Delete shared trip?"),
      message: targetTrip?.tripName
        ? tr(
            `คุณต้องการลบทริปที่แชร์ "${targetTrip.tripName}" ถาวรหรือไม่? (รายการค่าใช้จ่ายทั้งหมดของทุกคนในทริปนี้จะถูกลบ)`,
            `Permanently delete shared trip "${targetTrip.tripName}"? All expenses from every collaborator will be deleted.`
          )
        : tr(
            "คุณต้องการลบทริปที่แชร์นี้ถาวรหรือไม่? (รายการค่าใช้จ่ายทั้งหมดของทุกคนในทริปนี้จะถูกลบ)",
            "Permanently delete this shared trip? All expenses from every collaborator will be deleted."
          ),
      confirmText: tr("ลบทริป", "Delete trip"),
      danger: true
    });
    if (!confirmed) {
      return;
    }
    const wasActiveSharedTrip = state.sharedTripId === tripId;
    if (wasActiveSharedTrip) {
      detachSharedTripListeners();
    }
    try {
      const tripRef = db.collection("sharedTrips").doc(tripId);
      const expSnap = await tripRef.collection("expenses").get();
      const batch = db.batch();
      expSnap.forEach((docSnap) => batch.delete(docSnap.ref));
      batch.delete(tripRef);
      await batch.commit();

      if (wasActiveSharedTrip) {
        exitSharedTripMode(true);
      }
      state.sharedTrips = state.sharedTrips.filter((t) => t.id !== tripId);
      updateQuickActionCounts();
      renderCloudTripsList();
      if (state.showHomeView) renderHomeView();
      showMessage(tr("ลบทริปที่แชร์เรียบร้อยแล้ว", "Shared trip deleted."));
    } catch (err) {
      if (wasActiveSharedTrip && state.sharedTripId === tripId) {
        attachSharedTripListeners(tripId);
      }
      showMessage(tr(`ไม่สามารถลบทริปที่แชร์ได้: ${err.message}`, `Could not delete shared trip: ${err.message}`));
    }
  }

  function copySharedTripAsLocalTrip() {
    detachSharedTripListeners();
    state.sharedTripId = "";
    state.sharedTripMeta = null;
    state.tripId = "";
    state.publicViewToken = "";
    dom.sheetShareTrip.classList.add("hidden");
    recalculateState();
    showMessage(tr("คัดลอกเป็นทริปส่วนตัว (ออฟไลน์) เรียบร้อยแล้ว", "Copied as a personal offline trip."));
  }

  // ============================================================================
  // 8.6 Read-Only Public View Link (publicViews/{token})
  // ============================================================================

  function canManagePublicReadOnlyView() {
    if (state.isReadOnlyView || !state.currentUser) return false;
    return !isSharedTripActive() || isCurrentUserTripOwner();
  }

  async function persistPublicViewTokenOnCurrentTrip(token) {
    if (!db || !state.currentUser) return;
    try {
      if (state.sharedTripId && isCurrentUserTripOwner()) {
        await db.collection("sharedTrips").doc(state.sharedTripId).update({
          publicViewToken: token || "",
          updatedAtMs: Date.now(),
          updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      } else if (state.tripId) {
        await db
          .collection("users")
          .doc(state.currentUser.uid)
          .collection("trips")
          .doc(state.tripId)
          .set({ publicViewToken: token || "" }, { merge: true });
      }
    } catch (err) {
      console.warn("Could not save publicViewToken on trip doc:", err);
    }
  }

  async function publishPublicReadOnlyView() {
    if (!db || !state.currentUser) {
      showMessage(
        tr(
          "กรุณาเข้าสู่ระบบด้วย Google ก่อนสร้างลิงก์ดูอย่างเดียว",
          "Please sign in with Google before creating a read-only link."
        )
      );
      return;
    }
    if (!canManagePublicReadOnlyView()) {
      showMessage(
        tr(
          "เฉพาะเจ้าของทริปเท่านั้นที่สร้างหรืออัปเดตลิงก์ดูอย่างเดียวได้",
          "Only the trip owner can create or update the read-only link."
        )
      );
      return;
    }
    if (state.members.length === 0 && state.expenses.length === 0) {
      showMessage(
        tr(
          "กรุณาเพิ่มสมาชิกหรือค่าใช้จ่ายก่อนสร้างลิงก์ดูอย่างเดียว",
          "Please add members or expenses before creating a read-only link."
        )
      );
      return;
    }

    if (dom.btnPublishReadOnlyView) dom.btnPublishReadOnlyView.disabled = true;
    if (dom.btnPublishReadOnlyViewText) {
      dom.btnPublishReadOnlyViewText.textContent = tr(
        "กำลังอัปเดตลิงก์ดูอย่างเดียว...",
        "Updating read-only link..."
      );
    }

    try {
      const me = getCurrentUserMeta();
      const token = state.publicViewToken || generateInviteToken();
      const isNew = !state.publicViewToken;
      const finalTripName = (state.tripName || "").trim() || defaultTripName();
      const totalAmount = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
      const nowMs = Date.now();
      const viewRef = db.collection("publicViews").doc(token);

      // Step 1: Write parent publicViews doc FIRST so Security Rules can check ownerUid
      await viewRef.set({
        tripName: finalTripName,
        date: new Date().toLocaleString("th-TH"),
        ownerUid: me.uid,
        ownerName: me.name,
        enabled: true,
        members: serializeMembers(state.members),
        settlementStatus: state.settlementStatus || {},
        totalAmount,
        expensesCount: state.expenses.length,
        updatedAtMs: nowMs,
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp(),
        ...(isNew
          ? {
              createdAtMs: nowMs,
              createdAt: window.firebase.firestore.FieldValue.serverTimestamp()
            }
          : {})
      });

      // Step 2: Sync expenses subcollection in chunked batches (max 450/batch)
      const currentIds = new Set(state.expenses.map((e) => e.id));
      let strippedReceiptCount = 0;
      const BATCH_LIMIT = 450;

      for (let offset = 0; offset < state.expenses.length; offset += BATCH_LIMIT) {
        const batch = db.batch();
        const chunk = state.expenses.slice(offset, offset + BATCH_LIMIT);
        chunk.forEach((exp) => {
          const expRef = viewRef.collection("expenses").doc(exp.id);
          const expPayload = {
            id: exp.id,
            title: exp.title,
            amount: Number(exp.amount || 0),
            dateMillis: exp.dateMillis,
            date: toIsoDateString(exp.dateMillis),
            payerId: exp.payerId,
            participantIds: exp.participantIds || [],
            splitMode:
              exp.splitMode === "exact" || exp.splitMode === "shares"
                ? exp.splitMode
                : "headcount",
            splitValues:
              exp.splitValues && typeof exp.splitValues === "object"
                ? exp.splitValues
                : {},
            category: exp.category || "",
            receiptUrl: normalizeReceiptDataUrl(exp.receiptImageBase64),
            createdByUid: exp.createdByUid || "",
            createdByName: exp.createdByName || "",
            createdByAvatar: exp.createdByAvatar || "",
            createdAtMs: exp.createdAtMs || exp.dateMillis || nowMs,
            updatedAtMs: nowMs
          };
          if (estimateUtf8Bytes(expPayload) > FIRESTORE_SAFE_DOC_BYTES) {
            expPayload.receiptUrl = null;
            strippedReceiptCount += 1;
          }
          batch.set(expRef, expPayload);
        });
        await batch.commit();
      }

      // Step 3: Remove any stale expense docs from previous snapshot
      const existingSnap = await viewRef.collection("expenses").get();
      const staleRefs = [];
      existingSnap.forEach((docSnap) => {
        if (!currentIds.has(docSnap.id)) {
          staleRefs.push(docSnap.ref);
        }
      });
      for (let offset = 0; offset < staleRefs.length; offset += BATCH_LIMIT) {
        const delBatch = db.batch();
        staleRefs.slice(offset, offset + BATCH_LIMIT).forEach((ref) => delBatch.delete(ref));
        await delBatch.commit();
      }

      state.publicViewToken = token;
      await persistPublicViewTokenOnCurrentTrip(token);
      renderShareTripSheet();
      const note =
        strippedReceiptCount > 0
          ? tr(
              ` (ข้ามรูปสลิปขนาดเกิน 1 MB จำนวน ${strippedReceiptCount} รูป)`,
              ` (${strippedReceiptCount} oversized receipt(s) omitted)`
            )
          : "";
      showMessage(
        isNew
          ? tr(`👁️ สร้างลิงก์ดูอย่างเดียวเรียบร้อย!${note}`, `👁️ Read-only link created!${note}`)
          : tr(`👁️ อัปเดตข้อมูลลิงก์ดูอย่างเดียวแล้ว!${note}`, `👁️ Read-only link updated!${note}`)
      );
    } catch (err) {
      if (err && err.code === "permission-denied") {
        showMessage(
          tr(
            "ยังไม่ได้ตั้งค่า Firestore Rules สำหรับ publicViews กรุณาเพิ่มกฎ publicViews ใน Firebase Console ก่อนใช้งาน",
            "Firestore Rules for publicViews are missing. Please add them in Firebase Console."
          )
        );
      } else {
        showMessage(
          tr(
            `ไม่สามารถสร้างลิงก์ดูอย่างเดียวได้: ${err.message}`,
            `Failed to create read-only link: ${err.message}`
          )
        );
      }
    } finally {
      if (dom.btnPublishReadOnlyView) dom.btnPublishReadOnlyView.disabled = false;
      renderShareTripSheet();
    }
  }

  async function disablePublicReadOnlyView() {
    if (!db || !state.currentUser || !state.publicViewToken) return;
    const confirmed = await showConfirmDialog({
      title: tr("ปิดลิงก์ดูอย่างเดียว?", "Disable read-only link?"),
      message: tr(
        "คนที่เปิดลิงก์อยู่จะดูข้อมูลไม่ได้จนกว่าจะสร้างหรือเปิดใช้งานใหม่อีกครั้ง",
        "Anyone with this link won't be able to view the trip until re-enabled."
      ),
      confirmText: tr("ปิดลิงก์", "Disable link"),
      danger: true
    });
    if (!confirmed) {
      return;
    }

    try {
      await db.collection("publicViews").doc(state.publicViewToken).update({
        enabled: false,
        updatedAtMs: Date.now(),
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
      });
      state.publicViewToken = "";
      await persistPublicViewTokenOnCurrentTrip("");
      renderShareTripSheet();
      showMessage(tr("ปิดลิงก์ดูอย่างเดียวเรียบร้อยแล้ว", "Read-only link disabled."));
    } catch (err) {
      showMessage(
        tr(`ไม่สามารถปิดลิงก์ได้: ${err.message}`, `Failed to disable link: ${err.message}`)
      );
    }
  }

  async function openPublicReadOnlyView(token) {
    if (!db || !token) return;
    cancelCloudAutoSync();
    detachSharedTripListeners();

    state.isReadOnlyView = true;
    state.readOnlyViewToken = token;
    state.pendingReadOnlyToken = null;
    state.tripId = "";
    state.sharedTripId = "";
    state.sharedTripMeta = null;
    state.publicViewToken = "";
    document.body.classList.add("is-readonly");

    try {
      const viewRef = db.collection("publicViews").doc(token);
      const docSnap = await viewRef.get();
      if (!docSnap.exists) {
        throw new Error("NOT_FOUND");
      }
      const data = docSnap.data() || {};
      if (data.enabled === false) {
        throw new Error("DISABLED");
      }

      const expSnap = await viewRef.collection("expenses").get();
      const loadedExpenses = [];
      expSnap.forEach((expDoc) => {
        loadedExpenses.push(normalizeExpenseDoc(expDoc.id, expDoc.data() || {}));
      });
      loadedExpenses.sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));

      const rawMembers = Array.isArray(data.members) ? data.members : [];
      state.members = rawMembers.map((m) => ({
        id: m.id || generateId("m_"),
        name: m.name || "",
        promptPay: m.promptPay || "",
        headcount: Math.max(1, Number(m.headcount) || 1),
        avatarUrl: m.avatarUrl || ""
      }));
      state.expenses = loadedExpenses;
      state.settlementStatus =
        data.settlementStatus && typeof data.settlementStatus === "object"
          ? { ...data.settlementStatus }
          : {};
      state.tripName = data.tripName || tr("ทริปไม่มีชื่อ", "Untitled Trip");
      state.readOnlyOwnerName = data.ownerName || "";
      state.readOnlyUpdatedAtMs = Number(data.updatedAtMs) || 0;
      if (dom.tripNameInput) dom.tripNameInput.value = state.tripName;

      setView(false);
      recalculateState({ skipAutoSync: true, skipDraftSave: true });
      renderReadOnlyBanner();
    } catch (err) {
      exitReadOnlyView();
      if (err && err.message === "DISABLED") {
        showMessage(
          tr("ลิงก์ดูสรุปนี้ถูกเจ้าของทริปปิดใช้งานแล้ว", "This read-only link has been disabled by the owner.")
        );
      } else if (err && err.message === "NOT_FOUND") {
        showMessage(
          tr("ไม่พบทริปจากลิงก์นี้ หรือลิงก์อาจไม่ถูกต้อง", "Trip not found or invalid read-only link.")
        );
      } else if (err && err.code === "permission-denied") {
        showMessage(
          tr(
            "ไม่มีสิทธิ์เปิดดูลิงก์นี้ (ลิงก์อาจถูกปิดแล้ว หรือยังไม่ได้ตั้งค่า Firestore Rules สำหรับ publicViews)",
            "Unable to access this read-only link (it may be disabled or publicViews rules aren't configured)."
          )
        );
      } else {
        showMessage(
          tr(
            `ไม่สามารถเปิดลิงก์ดูสรุปได้: ${err?.message || ""}`,
            `Failed to open read-only link: ${err?.message || ""}`
          )
        );
      }
    }
  }

  function exitReadOnlyView() {
    state.isReadOnlyView = false;
    state.readOnlyViewToken = "";
    state.readOnlyOwnerName = "";
    state.readOnlyUpdatedAtMs = 0;
    state.pendingReadOnlyToken = null;
    document.body.classList.remove("is-readonly");
    clearReadOnlyParamFromUrl();

    const diskDraft = loadActiveDraft();
    state.tripId = diskDraft?.tripId || "";
    state.sharedTripId = diskDraft?.sharedTripId || "";
    state.sharedTripMeta = null;
    state.publicViewToken = "";
    state.tripName = diskDraft?.tripName || defaultTripName();
    state.members = Array.isArray(diskDraft?.members) ? diskDraft.members : [];
    state.expenses = Array.isArray(diskDraft?.expenses) ? diskDraft.expenses : [];
    state.settlementStatus =
      diskDraft?.settlementStatus && typeof diskDraft.settlementStatus === "object"
        ? diskDraft.settlementStatus
        : {};
    state.draftUpdatedAtMs = Number(diskDraft?.updatedAtMs) || 0;
    if (dom.tripNameInput) {
      dom.tripNameInput.value = state.tripName;
      dom.tripNameInput.readOnly = false;
    }

    renderReadOnlyBanner();
    setView(true);
    recalculateState({ skipAutoSync: true, skipDraftSave: true });
    if (state.currentUser && state.sharedTripId) {
      attachSharedTripListeners(state.sharedTripId);
    }
  }

  function renderReadOnlyBanner() {
    if (!dom.readOnlyBanner) return;
    dom.readOnlyBanner.classList.toggle("hidden", !state.isReadOnlyView);
    if (!state.isReadOnlyView) return;

    const ownerPart = state.readOnlyOwnerName
      ? tr(`โดย ${state.readOnlyOwnerName}`, `By ${state.readOnlyOwnerName}`)
      : "";
    const timePart = state.readOnlyUpdatedAtMs
      ? tr(
          `อัปเดต ${formatThaiDate(state.readOnlyUpdatedAtMs)}`,
          `Updated ${formatThaiDate(state.readOnlyUpdatedAtMs)}`
        )
      : "";
    const detail = [ownerPart, timePart].filter(Boolean).join(" · ");
    dom.readOnlyBannerSub.textContent = detail
      ? `${detail} · ${tr("ดูสลิปและ QR พร้อมเพย์ได้ แก้ไขไม่ได้", "Receipts & PromptPay QR available · view only")}`
      : tr(
          "ดูรายละเอียดค่าใช้จ่าย สลิป ยอดโอน และ QR พร้อมเพย์ได้ครบถ้วน",
          "You can view expenses, receipts, balances, and PromptPay QR"
        );
  }

  // ============================================================================
  // 9. Friend Book Actions & Trip Member Actions
  // ============================================================================

  function upsertFriendInBook(name, promptPay = "", previousName = null, avatarUrl = undefined) {
    const trimmedName = (name || "").trim();
    if (!trimmedName) return;
    const trimmedPp = (promptPay || "").trim();

    const updated = [...state.friendBook];
    const matchKey = (previousName || trimmedName).toLowerCase();
    const idx = updated.findIndex((f) => f.name.toLowerCase() === matchKey);

    if (idx >= 0) {
      updated[idx] = {
        ...updated[idx],
        name: trimmedName,
        promptPay: trimmedPp || updated[idx].promptPay || "",
        avatarUrl:
          avatarUrl !== undefined ? avatarUrl : updated[idx].avatarUrl || ""
      };
    } else {
      updated.push({
        id: generateId("sf_"),
        name: trimmedName,
        promptPay: trimmedPp,
        avatarUrl: avatarUrl || ""
      });
    }

    state.friendBook = updated;
    saveLocalFriendBook(updated);
    updateQuickActionCounts();
    saveSavedFriendsToCloud(updated);
  }

  function saveFriendGroupsState(groups) {
    state.friendGroups = groups;
    saveLocalFriendGroups(groups);
    saveFriendGroupsToCloud(groups);
    renderMembersSection();
    renderAddMemberBookSection();
    renderFriendBookList();
  }

  async function createFriendGroup() {
    const raw = await showPromptDialog({
      title: tr("สร้างกลุ่มเพื่อนใหม่", "New Friend Group"),
      message: tr(
        "ตั้งชื่อกลุ่มเพื่อดึงเพื่อนหลายคนเข้าทริปได้ในคลิกเดียว",
        "Name a group to pull multiple friends into a trip in one tap."
      ),
      label: tr("ชื่อกลุ่มเพื่อน", "Group name"),
      placeholder: tr("เช่น แก๊งประจำ, เพื่อนที่ทำงาน", "e.g., Close Friends, Coworkers"),
      confirmText: tr("สร้างกลุ่ม", "Create")
    });
    const name = (raw || "").trim();
    if (!name) return;
    if (state.friendGroups.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
      showMessage(tr(`มีกลุ่ม "${name}" อยู่แล้ว`, `Group "${name}" already exists.`));
      return;
    }
    const newGroup = { id: generateId("fg_"), name, memberIds: [] };
    state.selectedFriendGroupId = newGroup.id;
    saveFriendGroupsState([...state.friendGroups, newGroup]);
    showMessage(tr(`สร้างกลุ่ม "${name}" เรียบร้อยแล้ว`, `Created group "${name}".`));
  }

  async function renameFriendGroup(groupId) {
    const target = state.friendGroups.find((g) => g.id === groupId);
    if (!target) return;
    const raw = await showPromptDialog({
      title: tr("เปลี่ยนชื่อกลุ่มเพื่อน", "Rename Friend Group"),
      label: tr("ชื่อกลุ่มใหม่", "New group name"),
      defaultValue: target.name,
      confirmText: tr("บันทึก", "Save")
    });
    const name = (raw || "").trim();
    if (!name) return;
    const updated = state.friendGroups.map((g) =>
      g.id === groupId ? { ...g, name } : g
    );
    saveFriendGroupsState(updated);
    showMessage(tr(`เปลี่ยนชื่อกลุ่มเป็น "${name}" แล้ว`, `Renamed group to "${name}".`));
  }

  async function deleteFriendGroup(groupId) {
    const target = state.friendGroups.find((g) => g.id === groupId);
    if (!target) return;
    const confirmed = await showConfirmDialog({
      title: tr("ยืนยันการลบกลุ่มเพื่อน?", "Delete friend group?"),
      message: tr(
        `ต้องการลบกลุ่ม "${target.name}" หรือไม่? (รายชื่อเพื่อนในสมุดจะไม่ถูกลบ)`,
        `Delete group "${target.name}"? (Friends in your book won't be deleted.)`
      ),
      confirmText: tr("ลบกลุ่ม", "Delete group"),
      danger: true
    });
    if (!confirmed) {
      return;
    }
    if (state.selectedFriendGroupId === groupId) {
      state.selectedFriendGroupId = "";
    }
    saveFriendGroupsState(state.friendGroups.filter((g) => g.id !== groupId));
    showMessage(tr(`ลบกลุ่ม "${target.name}" แล้ว`, `Deleted group "${target.name}".`));
  }

  function toggleFriendInGroup(groupId, friendId) {
    const updated = state.friendGroups.map((g) => {
      if (g.id !== groupId) return g;
      const exists = g.memberIds.includes(friendId);
      return {
        ...g,
        memberIds: exists
          ? g.memberIds.filter((id) => id !== friendId)
          : [...g.memberIds, friendId]
      };
    });
    saveFriendGroupsState(updated);
  }

  function addFriendGroupToTrip(group) {
    if (!group) return;
    if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ถูกปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }
    const idSet = new Set(group.memberIds || []);
    const currentNames = new Set(state.members.map((m) => m.name.toLowerCase()));
    const toAdd = state.friendBook
      .filter((f) => idSet.has(f.id) && !currentNames.has(f.name.toLowerCase()))
      .map((f) => ({
        id: generateId("m_"),
        name: f.name,
        promptPay: f.promptPay || "",
        headcount: 1,
        avatarUrl: f.avatarUrl || ""
      }));
    if (toAdd.length === 0) {
      showMessage(
        tr(
          `สมาชิกในกลุ่ม "${group.name}" อยู่ในทริปครบแล้ว`,
          `All members of "${group.name}" are already in this trip.`
        )
      );
      return;
    }
    state.members = [...state.members, ...toAdd];
    recalculateState();
    if (isSharedTripActive()) {
      syncSharedTripMetaFields({ friendsData: serializeMembers(state.members) }).catch(
        (err) => showMessage(tr(`ซิงค์รายชื่อสมาชิกไม่สำเร็จ: ${err.message}`, `Failed to sync members: ${err.message}`))
      );
    }
    renderAddMemberBookSection();
    renderFriendBookList();
    showMessage(
      tr(
        `ดึงกลุ่ม "${group.name}" เข้าทริป ${toAdd.length} คนแล้ว`,
        `Added ${toAdd.length} friends from "${group.name}".`
      )
    );
  }

  async function deleteFriendFromBook(friendId) {
    const target = state.friendBook.find((f) => f.id === friendId);
    const confirmed = await showConfirmDialog({
      title: tr("ลบออกจากสมุดเพื่อน?", "Delete from Friend Book?"),
      message: target?.name
        ? tr(
            `ต้องการลบ "${target.name}" ออกจากสมุดรายชื่อประจำหรือไม่?`,
            `Delete "${target.name}" from your Friend Book?`
          )
        : tr(
            "ต้องการลบเพื่อนคนนี้ออกจากสมุดรายชื่อประจำหรือไม่?",
            "Delete this friend from your Friend Book?"
          ),
      confirmText: tr("ลบรายชื่อ", "Delete"),
      danger: true
    });
    if (!confirmed) return;
    if (state.editingBookFriendId === friendId) {
      resetFriendBookForm();
    }
    state.friendBook = state.friendBook.filter((f) => f.id !== friendId);
    saveLocalFriendBook(state.friendBook);
    updateQuickActionCounts();
    saveSavedFriendsToCloud(state.friendBook);

    const prunedGroups = state.friendGroups.map((g) => ({
      ...g,
      memberIds: (g.memberIds || []).filter((id) => id !== friendId)
    }));
    const changedGroups = prunedGroups.some(
      (g, i) => g.memberIds.length !== state.friendGroups[i].memberIds.length
    );
    if (changedGroups) {
      state.friendGroups = prunedGroups;
      saveLocalFriendGroups(prunedGroups);
      saveFriendGroupsToCloud(prunedGroups);
    }

    renderFriendBookList();
    renderMembersSection();
    renderAddMemberBookSection();
  }

  function addMemberToTrip(
    name,
    promptPay = "",
    headcount = 1,
    shouldRemember = true,
    avatarUrl = ""
  ) {
    const trimmedName = (name || "").trim();
    if (!trimmedName) {
      showMessage(tr("กรุณากรอกชื่อเพื่อน", "Please enter a friend's name."));
      return false;
    }
    const exists = state.members.some(
      (m) => m.name.toLowerCase() === trimmedName.toLowerCase()
    );
    if (exists) {
      showMessage(tr(`มีชื่อ "${trimmedName}" อยู่ในทริปแล้ว`, `"${trimmedName}" is already in this trip.`));
      return false;
    }

    const matchingBookFriend = state.friendBook.find(
      (f) => f.name.toLowerCase() === trimmedName.toLowerCase()
    );
    const resolvedAvatarUrl =
      (avatarUrl || "").trim() || (matchingBookFriend?.avatarUrl || "");

    if (shouldRemember) {
      upsertFriendInBook(
        trimmedName,
        promptPay,
        null,
        resolvedAvatarUrl ? resolvedAvatarUrl : undefined
      );
    }

    const newMember = {
      id: generateId("m_"),
      name: trimmedName,
      promptPay: (promptPay || "").trim(),
      headcount: Math.max(1, Number(headcount) || 1),
      avatarUrl: resolvedAvatarUrl
    };

    if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ถูกปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return false;
    }

    state.members = [...state.members, newMember];
    recalculateState();
    if (isSharedTripActive()) {
      syncSharedTripMetaFields({ friendsData: serializeMembers(state.members) }).catch(
        (err) => showMessage(tr(`ซิงค์รายชื่อสมาชิกไม่สำเร็จ: ${err.message}`, `Failed to sync members: ${err.message}`))
      );
    }
    return true;
  }

  function addAllSavedFriendsToTrip() {
    const currentNames = new Set(state.members.map((m) => m.name.toLowerCase()));
    const toAdd = state.friendBook
      .filter((f) => !currentNames.has(f.name.toLowerCase()))
      .map((f) => ({
        id: generateId("m_"),
        name: f.name,
        promptPay: f.promptPay || "",
        headcount: 1,
        avatarUrl: f.avatarUrl || ""
      }));

    if (toAdd.length === 0) {
      showMessage(tr("เพื่อนในสมุดทุกคนอยู่ในทริปแล้ว", "All friends from your book are already in this trip."));
      return;
    }
    if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ถูกปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }
    state.members = [...state.members, ...toAdd];
    recalculateState();
    if (isSharedTripActive()) {
      syncSharedTripMetaFields({ friendsData: serializeMembers(state.members) }).catch(
        (err) => showMessage(tr(`ซิงค์รายชื่อสมาชิกไม่สำเร็จ: ${err.message}`, `Failed to sync members: ${err.message}`))
      );
    }
    renderAddMemberBookSection();
    renderFriendBookList();
    showMessage(
      tr(
        `เพิ่มเพื่อนจากสมุดเข้าทริป ${toAdd.length} คนเรียบร้อย!`,
        `Added ${toAdd.length} friends from Friend Book!`
      )
    );
  }

  function updateMemberInTrip(memberId, name, promptPay, headcount, avatarUrl) {
    const trimmed = (name || "").trim();
    if (!trimmed) {
      showMessage(tr("กรุณาระบุชื่อเพื่อน", "Please enter a friend's name."));
      return;
    }
    const oldMember = state.members.find((m) => m.id === memberId);
    const finalAvatarUrl =
      avatarUrl !== undefined ? avatarUrl : oldMember?.avatarUrl || "";

    upsertFriendInBook(
      trimmed,
      promptPay,
      oldMember ? oldMember.name : null,
      finalAvatarUrl
    );

    if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ถูกปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }
    state.members = state.members.map((m) =>
      m.id === memberId
        ? {
            ...m,
            name: trimmed,
            promptPay: (promptPay || "").trim(),
            headcount: Math.max(1, Number(headcount) || 1),
            avatarUrl: finalAvatarUrl
          }
        : m
    );
    recalculateState();
    if (isSharedTripActive()) {
      syncSharedTripMetaFields({ friendsData: serializeMembers(state.members) }).catch(
        (err) => showMessage(tr(`ซิงค์รายชื่อสมาชิกไม่สำเร็จ: ${err.message}`, `Failed to sync members: ${err.message}`))
      );
    }
    showMessage(tr(`บันทึกข้อมูลของ "${trimmed}" เรียบร้อยแล้ว`, `Saved changes for "${trimmed}".`));
  }

  function removeMemberFromTrip(memberId) {
    if (isSharedTripActive() && !isCurrentUserTripOwner()) {
      showMessage(
        tr(
          "เฉพาะเจ้าของทริปเท่านั้นที่ลบสมาชิกออกจากทริปที่แชร์ได้",
          "Only the trip owner can remove members from a shared trip."
        )
      );
      return;
    }
    state.members = state.members.filter((m) => m.id !== memberId);
    const affectedExpenses = [];
    const deletedExpenseIds = [];
    const updatedExpenses = [];

    state.expenses.forEach((e) => {
      if (e.payerId === memberId) {
        deletedExpenseIds.push(e.id);
        return;
      }
      const nextParticipants = (e.participantIds || []).filter((id) => id !== memberId);
      if (nextParticipants.length === 0) {
        deletedExpenseIds.push(e.id);
        return;
      }
      if (nextParticipants.length !== (e.participantIds || []).length) {
        const nextExp = { ...e, participantIds: nextParticipants };
        affectedExpenses.push(nextExp);
        updatedExpenses.push(nextExp);
      } else {
        updatedExpenses.push(e);
      }
    });

    state.expenses = updatedExpenses;
    recalculateState();

    if (isSharedTripActive() && db && state.currentUser) {
      const tripRef = db.collection("sharedTrips").doc(state.sharedTripId);
      const batch = db.batch();
      batch.update(tripRef, {
        friendsData: serializeMembers(state.members),
        totalAmount: state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0),
        expensesCount: state.expenses.length,
        updatedAtMs: Date.now(),
        updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
      });
      deletedExpenseIds.forEach((id) => {
        batch.delete(tripRef.collection("expenses").doc(id));
      });
      affectedExpenses.forEach((exp) => {
        batch.update(tripRef.collection("expenses").doc(exp.id), {
          participantIds: exp.participantIds,
          updatedAtMs: Date.now(),
          updatedAt: window.firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      batch.commit().catch((err) => {
        showMessage(tr(`ซิงค์การลบสมาชิกไม่สำเร็จ: ${err.message}`, `Failed to sync member removal: ${err.message}`));
      });
    }
  }

  // ============================================================================
  // 10. Rendering Functions
  // ============================================================================

  function setView(showHome) {
    state.showHomeView = Boolean(showHome);
    if (dom.homeView) dom.homeView.classList.toggle("hidden", !state.showHomeView);
    if (dom.tripView) dom.tripView.classList.toggle("hidden", state.showHomeView);
    if (dom.fabAddExpense && state.showHomeView) {
      dom.fabAddExpense.classList.add("hidden");
    }
    if (state.showHomeView) {
      renderHomeView();
      window.scrollTo({ top: 0, behavior: "instant" });
    } else {
      renderAll();
    }
  }

  function getCombinedSortedCloudTrips() {
    return [...state.sharedTrips, ...state.cloudTrips].sort(
      (a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0)
    );
  }

  function parseInviteLinkInput(raw) {
    const trimmed = (raw || "").trim();
    if (!trimmed) return null;
    try {
      const urlObj =
        trimmed.startsWith("http://") ||
        trimmed.startsWith("https://") ||
        trimmed.startsWith("tripcalc://")
          ? new URL(trimmed)
          : new URL(`https://placeholder/?${trimmed.replace(/^\?/, "")}`);
      const tripId = (urlObj.searchParams.get("sharedTrip") || "").trim();
      const token = (urlObj.searchParams.get("invite") || "").trim();
      if (tripId && token) return { tripId, token };
    } catch (_) {}
    return null;
  }

  function openTripFromCloud(trip) {
    if (!trip) return;
    if (state.isReadOnlyView) {
      state.isReadOnlyView = false;
      state.readOnlyViewToken = "";
      document.body.classList.remove("is-readonly");
      clearReadOnlyParamFromUrl();
    }
    if (trip.isShared) {
      cancelCloudAutoSync();
      state.tripId = "";
      state.sharedTripId = trip.id;
      state.publicViewToken = trip.publicViewToken || "";
      state.sharedTripMeta = {
        ownerUid: trip.ownerUid,
        ownerName: trip.ownerName,
        ownerEmail: trip.ownerEmail,
        ownerAvatar: trip.ownerAvatar,
        inviteToken: trip.inviteToken,
        shareEnabled: trip.shareEnabled,
        allowedUids: trip.allowedUids,
        collaborators: trip.collaborators
      };
      state.tripName = trip.tripName;
      state.members = trip.members;
      state.expenses = [];
      state.settlementStatus = trip.settlementStatus || {};
      dom.tripNameInput.value = state.tripName;
      setView(false);
      recalculateState({ skipAutoSync: true });
      attachSharedTripListeners(trip.id);
      showMessage(tr(`🤝 เปิดทริปแชร์ "${trip.tripName}" แบบเรียลไทม์แล้ว`, `🤝 Opened shared trip "${trip.tripName}" live.`));
    } else {
      cancelCloudAutoSync();
      detachSharedTripListeners();
      state.sharedTripId = "";
      state.sharedTripMeta = null;
      state.tripId = trip.id;
      state.publicViewToken = trip.publicViewToken || "";
      state.tripName = trip.tripName;
      state.members = trip.members;
      state.expenses = trip.expenses;
      state.settlementStatus = trip.settlementStatus || {};
      dom.tripNameInput.value = state.tripName;
      setView(false);
      recalculateState({ skipAutoSync: true });
      showMessage(tr(`📥 โหลดข้อมูล "${trip.tripName}" เพื่อแก้ไขเรียบร้อย`, `📥 Loaded "${trip.tripName}".`));
    }
  }

  function startNewTripFromHome() {
    cancelCloudAutoSync();
    detachSharedTripListeners();
    state.tripId = "";
    state.sharedTripId = "";
    state.sharedTripMeta = null;
    state.publicViewToken = "";
    state.tripName = defaultTripName();
    state.members = [];
    state.expenses = [];
    state.settlementStatus = {};
    state.lastDeletedExpense = null;
    state.editingExpenseId = null;
    state.expenseSearch = "";
    state.expenseSort = "date_desc";
    state.expenseFilter = "all";
    if (dom.expenseSearchInput) dom.expenseSearchInput.value = "";
    if (dom.expenseSortSelect) dom.expenseSortSelect.value = "date_desc";
    if (dom.btnClearExpenseSearch) dom.btnClearExpenseSearch.classList.add("hidden");
    dom.tripNameInput.value = state.tripName;
    setView(false);
    recalculateState({ skipAutoSync: true, skipDraftSave: true });
  }

  function renderHomeView() {
    if (!dom.homeView) return;
    const user = state.currentUser;
    const isSignedIn = Boolean(user);
    const expectingCloudUser = Boolean(user || (!state.authResolved && state.authHint));
    const isLoadingCloudLatest =
      expectingCloudUser &&
      (!state.authResolved || !state.cloudHistoryLoaded || !state.sharedTripsLoaded);
    const combined = isSignedIn ? getCombinedSortedCloudTrips() : [];
    const latestCloud = combined[0] || null;
    const hasDraftContent =
      state.members.length > 0 ||
      state.expenses.length > 0 ||
      Boolean(state.tripId) ||
      Boolean(state.sharedTripId);
    const draftIsUnsavedLocal =
      hasDraftContent && !state.tripId && !state.sharedTripId;

    let latestSource = null;
    if (isLoadingCloudLatest && !latestCloud) {
      latestSource = { type: "loading" };
    } else if (!isSignedIn) {
      if (hasDraftContent) latestSource = { type: "draft" };
    } else if (!latestCloud) {
      if (hasDraftContent) latestSource = { type: "draft" };
    } else if (
      draftIsUnsavedLocal &&
      state.draftUpdatedAtMs > (latestCloud.updatedAtMs || 0)
    ) {
      latestSource = { type: "draft" };
    } else {
      latestSource = { type: "cloud", trip: latestCloud };
    }

    // Greeting (use cached auth hint before Firebase resolves to avoid Guest flash)
    const greetingUser = user || (!state.authResolved ? state.authHint : null);
    if (greetingUser) {
      const firstName =
        (greetingUser.displayName || "").trim().split(/\s+/)[0] ||
        (greetingUser.email || "").split("@")[0] ||
        tr("ผู้ใช้", "User");
      dom.homeGreetingTitle.textContent = tr(`สวัสดี, ${firstName} 👋`, `Hi, ${firstName} 👋`);
      dom.homeGreetingSub.textContent = tr(
        "เปิดทริปล่าสุดเพื่อกรอกต่อ หรือเริ่มสร้างทริปใหม่ได้เลย",
        "Continue your latest trip or start a new one anytime"
      );
    } else {
      dom.homeGreetingTitle.textContent = tr("พร้อมหารค่าทริปแล้วหรือยัง? 👋", "Ready to split trip expenses? 👋");
      dom.homeGreetingSub.textContent = tr(
        "ใช้งานแบบ Guest ได้ทันที (เก็บในเครื่อง) หรือเข้าสู่ระบบเพื่อซิงค์ Cloud",
        "Start as Guest right away (local storage) or sign in to sync Cloud"
      );
    }

    // Shortcut friend book count
    dom.homeFriendBookLabel.textContent =
      state.friendBook.length > 0
        ? tr(`สมุดเพื่อน (${state.friendBook.length})`, `Friends (${state.friendBook.length})`)
        : tr("สมุดเพื่อน", "Friend Book");

    // Unified full-Home loading view while syncing initial Cloud data
    const isFullHomeLoading = latestSource?.type === "loading";
    dom.homeView.classList.toggle("is-cloud-loading", isFullHomeLoading);
    if (dom.homeCloudLoadingView) {
      dom.homeCloudLoadingView.classList.toggle("hidden", !isFullHomeLoading);
    }
    if (dom.homeCloudStatusIcon) {
      dom.homeCloudStatusIcon.textContent = isFullHomeLoading ? "sync" : "cloud_done";
    }
    if (dom.homeCloudStatusText) {
      dom.homeCloudStatusText.textContent = isFullHomeLoading
        ? tr("กำลังซิงค์...", "Syncing...")
        : tr("ซิงค์แล้ว", "Synced");
    }

    // Latest trip vs empty start
    const hasLatest = Boolean(latestSource) && !isFullHomeLoading;
    dom.homeLatestCard.classList.toggle("hidden", !hasLatest);
    dom.homeActionsRow.classList.toggle("hidden", !hasLatest);
    dom.homeEmptyStartCard.classList.toggle("hidden", isFullHomeLoading || hasLatest);

    if (hasLatest) {
      dom.homeLatestCard.classList.remove("is-loading");
      if (dom.btnHomeContinueLatest) {
        dom.btnHomeContinueLatest.disabled = false;
      }

      let badgeText = "Cloud";
      let badgeClass = "";
      let dotColor = "var(--primary)";
      if (latestSource.type === "cloud") {
        const t = latestSource.trip;
        const isShared = Boolean(t.isShared);
        const isOwner = isShared && t.ownerUid === user?.uid;
        const expCount = isShared ? t.expensesCount || 0 : t.expenses.length;
        const total =
          typeof t.totalAmount === "number"
            ? t.totalAmount
            : t.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
        const dateStr = formatTripCardDate(t);
        const headcount = totalHeadcountOf(t.members);
        dom.homeLatestSectionLabel.textContent = tr("ทริปล่าสุดของคุณ", "Your Latest Trip");
        dom.homeLatestTitle.textContent = t.tripName || tr("ทริปไม่มีชื่อ", "Untitled Trip");
        dom.homeLatestMeta.textContent = dateStr
          ? tr(
              `${headcount} คน · ${expCount} รายการ · ${dateStr}`,
              `${pluralEn(headcount, "person", "people")} · ${pluralEn(expCount, "item")} · ${dateStr}`
            )
          : tr(
              `${headcount} คน · ${expCount} รายการ`,
              `${pluralEn(headcount, "person", "people")} · ${pluralEn(expCount, "item")}`
            );
        dom.homeLatestTotal.textContent = `฿${formatAmount(total)}`;
        if (isShared && !t.shareEnabled) {
          badgeText = tr("ปิดรับแก้ไข", "Editing Closed");
          badgeClass = "is-amber";
          dotColor = "#F59E0B";
        } else if (isShared && isOwner) {
          badgeText = tr("แชร์ · เจ้าของ", "Shared · Owner");
          badgeClass = "is-teal";
          dotColor = "#14B8A6";
        } else if (isShared) {
          badgeText = tr("แชร์ · ร่วมกรอก", "Shared · Editor");
          badgeClass = "";
          dotColor = "#4F46E5";
        } else {
          badgeText = "Cloud";
          badgeClass = "";
          dotColor = "#4F46E5";
        }
        dom.btnHomeContinueLatest.onclick = () => openTripFromCloud(t);
      } else {
        const total = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
        const dateStr = state.draftUpdatedAtMs
          ? formatThaiDate(state.draftUpdatedAtMs)
          : "";
        const headcount = totalHeadcountOf(state.members);
        dom.homeLatestSectionLabel.textContent = tr("ทริปล่าสุดในเครื่อง", "Latest Local Trip");
        dom.homeLatestTitle.textContent = state.tripName || defaultTripName();
        dom.homeLatestMeta.textContent = dateStr
          ? tr(
              `${headcount} คน · ${state.expenses.length} รายการ · ${dateStr}`,
              `${pluralEn(headcount, "person", "people")} · ${pluralEn(state.expenses.length, "item")} · ${dateStr}`
            )
          : tr(
              `${headcount} คน · ${state.expenses.length} รายการ`,
              `${pluralEn(headcount, "person", "people")} · ${pluralEn(state.expenses.length, "item")}`
            );
        dom.homeLatestTotal.textContent = `฿${formatAmount(total)}`;
        badgeText = tr("ในเครื่อง", "On Device");
        badgeClass = "is-amber";
        dotColor = "#F59E0B";
        dom.btnHomeContinueLatest.onclick = () => {
          dom.tripNameInput.value = state.tripName;
          setView(false);
          recalculateState({ skipAutoSync: true, skipDraftSave: true });
          if (state.sharedTripId && state.currentUser) {
            attachSharedTripListeners(state.sharedTripId);
          }
        };
      }
      dom.homeLatestBadge.textContent = badgeText;
      dom.homeLatestBadge.className = `home-status-pill ${badgeClass}`.trim();
      dom.homeLatestDot.style.background = dotColor;

      dom.homeHistorySub.textContent = isSignedIn
        ? combined.length > 0
          ? tr(`ดูทั้งหมด ${combined.length} ทริป`, `View all ${pluralEn(combined.length, "trip")}`)
          : tr("ยังไม่มีประวัติ", "No history yet")
        : tr("เข้าสู่ระบบเพื่อดู", "Sign in to view");
    } else {
      dom.homeLatestCard.classList.remove("is-loading");
      if (dom.btnHomeContinueLatest) {
        dom.btnHomeContinueLatest.disabled = false;
      }
      dom.homeEmptySecondaryIcon.textContent = isSignedIn ? "history" : "login";
      dom.homeEmptySecondaryText.textContent = isSignedIn
        ? tr("ตรวจสอบประวัติทริปบน Cloud", "Check Cloud trip history")
        : tr("เข้าสู่ระบบเพื่อดึงประวัติจาก Cloud", "Sign in to load Cloud history");
    }

    // Recent preview list (Signed In: up to 3 latest Personal + up to 3 latest Shared) vs Guest notice
    const recentPrivateTrips = isSignedIn
      ? [...state.cloudTrips]
          .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))
          .slice(0, 3)
      : [];
    const recentSharedTrips = isSignedIn
      ? [...state.sharedTrips]
          .sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0))
          .slice(0, 3)
      : [];
    const hasRecentAny = recentPrivateTrips.length > 0 || recentSharedTrips.length > 0;

    dom.homeRecentCard.classList.toggle(
      "hidden",
      isFullHomeLoading || !isSignedIn || !hasRecentAny
    );
    dom.homeGuestNoticeCard.classList.toggle("hidden", isFullHomeLoading || isSignedIn);

    if (isSignedIn && hasRecentAny) {
      dom.homeRecentList.innerHTML = "";
      const appendRecentGroup = (trips, isSharedGroup) => {
        if (!trips.length) return;
        const header = document.createElement("div");
        header.className = `home-recent-group-label ${isSharedGroup ? "is-shared" : ""}`.trim();
        header.innerHTML = `<span class="material-symbols-rounded">${isSharedGroup ? "group" : "lock"}</span>`;
        const labelSpan = document.createElement("span");
        labelSpan.textContent = isSharedGroup
          ? tr("ทริปที่แชร์ล่าสุด", "Recent Shared Trips")
          : tr("ทริปส่วนตัวล่าสุด", "Recent Personal Trips");
        header.appendChild(labelSpan);
        dom.homeRecentList.appendChild(header);

        trips.forEach((trip) => {
          const isShared = Boolean(trip.isShared);
          const isOwner = isShared && trip.ownerUid === user.uid;
          const expCount = isShared ? trip.expensesCount || 0 : trip.expenses.length;
          const headcount = totalHeadcountOf(trip.members);
          const total =
            typeof trip.totalAmount === "number"
              ? trip.totalAmount
              : trip.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
          const dateStr = formatTripCardDate(trip);
          const roleSuffix = !isShared
            ? tr(`${expCount} รายการ`, pluralEn(expCount, "item"))
            : !trip.shareEnabled
            ? tr("ปิดรับแก้ไข", "Editing Closed")
            : isOwner
            ? tr("เจ้าของ", "Owner")
            : tr("ร่วมกรอก", "Editor");

          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "home-recent-row";

          const iconBox = document.createElement("div");
          iconBox.className = `home-recent-icon ${isShared ? "is-shared" : ""}`;
          iconBox.innerHTML = `<span class="material-symbols-rounded">${isShared ? "group" : "history"}</span>`;

          const main = document.createElement("div");
          main.className = "home-recent-main";

          const nameEl = document.createElement("div");
          nameEl.className = "home-recent-name";
          nameEl.textContent = trip.tripName || tr("ทริปไม่มีชื่อ", "Untitled Trip");

          const subEl = document.createElement("div");
          subEl.className = "home-recent-sub";
          subEl.textContent = dateStr
            ? tr(
                `${dateStr} · ${headcount} คน · ${roleSuffix}`,
                `${dateStr} · ${pluralEn(headcount, "person", "people")} · ${roleSuffix}`
              )
            : tr(
                `${headcount} คน · ${roleSuffix}`,
                `${pluralEn(headcount, "person", "people")} · ${roleSuffix}`
              );

          const amtEl = document.createElement("div");
          amtEl.className = "home-recent-amount";
          amtEl.textContent = `฿${formatAmount(total)}`;

          main.appendChild(nameEl);
          main.appendChild(subEl);
          btn.appendChild(iconBox);
          btn.appendChild(main);
          btn.appendChild(amtEl);
          btn.addEventListener("click", () => openTripFromCloud(trip));
          dom.homeRecentList.appendChild(btn);
        });
      };

      appendRecentGroup(recentPrivateTrips, false);
      appendRecentGroup(recentSharedTrips, true);
    }
  }

  function renderAll() {
    renderHeroSection();
    renderSharedTripBanner();
    renderReadOnlyBanner();
    renderMembersSection();
    renderExpensesSection();
    renderBalancesSection();
    renderSettlementsSection();
    renderCategoryStatsSection();
    updateQuickActionCounts();
    if (state.showHomeView) {
      renderHomeView();
    }
  }

  function renderSharedTripBanner() {
    if (!dom.sharedTripBanner) return;
    const active = !state.isReadOnlyView && isSharedTripActive();
    dom.sharedTripBanner.classList.toggle("hidden", !active);
    if (!active) return;

    const meta = state.sharedTripMeta;
    const isOwner = isCurrentUserTripOwner();
    const isLocked = !meta.shareEnabled;
    const collabs = Object.values(meta.collaborators || {});
    const count = Math.max(collabs.length, (meta.allowedUids || []).length, 1);

    dom.sharedTripBanner.classList.toggle("is-locked", isLocked);
    dom.sharedBannerTitle.textContent = isLocked
      ? tr("ปิดรับการแก้ไขชั่วคราว", "Editing Temporarily Paused")
      : tr("ซิงค์สดร่วมกัน", "Live Shared Sync");
    dom.sharedBannerRole.textContent = isOwner ? tr("เจ้าของ", "Owner") : tr("ผู้ร่วมกรอก", "Editor");
    dom.sharedBannerRole.classList.toggle("role-editor", !isOwner);
    dom.sharedBannerSub.textContent = isLocked
      ? tr(`เฉพาะเจ้าของทริปแก้ไขได้ · ${count} คนมีสิทธิ์`, `Owner only · ${pluralEn(count, "collaborator")}`)
      : tr(`อัปเดตเรียลไทม์ · ${count} คนมีสิทธิ์`, `Real-time sync · ${pluralEn(count, "collaborator")}`);

    dom.sharedBannerAvatars.innerHTML = "";
    collabs.slice(0, 4).forEach((c) => {
      const av = document.createElement("div");
      av.className = "avatar-circle avatar-xs";
      av.title = c.name || c.email || "";
      applyAvatarStyle(av, c.name || c.email || "?", c.avatarUrl || "");
      dom.sharedBannerAvatars.appendChild(av);
    });
  }

  function openShareTripSheet() {
    renderShareTripSheet();
    dom.sheetShareTrip.classList.remove("hidden");
  }

  function renderShareTripSheet() {
    const signedIn = Boolean(state.currentUser);
    const active = isSharedTripActive();

    dom.shareStateSignIn.classList.toggle("hidden", signedIn);
    dom.shareStateSetup.classList.toggle("hidden", !signedIn || active);
    dom.shareStateActive.classList.toggle("hidden", !signedIn || !active);

    if (dom.shareReadOnlySection) {
      const canShowRo = signedIn && canManagePublicReadOnlyView();
      dom.shareReadOnlySection.classList.toggle("hidden", !canShowRo);
      if (canShowRo) {
        const hasRo = Boolean(state.publicViewToken);
        if (dom.readOnlyLinkActiveWrap) {
          dom.readOnlyLinkActiveWrap.classList.toggle("hidden", !hasRo);
        }
        if (dom.readOnlyLinkInput) {
          dom.readOnlyLinkInput.value = hasRo ? buildPublicViewUrl(state.publicViewToken) : "";
        }
        if (dom.btnPublishReadOnlyViewText) {
          dom.btnPublishReadOnlyViewText.textContent = hasRo
            ? tr("อัปเดตข้อมูลลิงก์ล่าสุด", "Update read-only snapshot")
            : tr("สร้างลิงก์ดูอย่างเดียว", "Create read-only link");
        }
      }
    }

    if (!signedIn) {
      dom.shareTripSheetSubtitle.textContent = tr(
        "เข้าสู่ระบบด้วย Google เพื่อสร้างลิงก์แชร์และบันทึกชื่อผู้กรอกแต่ละรายการ",
        "Sign in with Google to create invite links and track who added each expense."
      );
      return;
    }

    if (!active) {
      dom.shareTripSheetSubtitle.textContent = tr(
        "สร้างลิงก์เชิญให้เพื่อนล็อกอินและช่วยบันทึกค่าใช้จ่ายแบบเรียลไทม์ พร้อมระบุชื่อผู้บันทึก",
        "Create an invite link so friends can sign in and add expenses live with recorder attribution."
      );
      return;
    }

    const meta = state.sharedTripMeta;
    const isOwner = isCurrentUserTripOwner();
    dom.shareTripSheetSubtitle.textContent = isOwner
      ? tr(
          "คุณเป็นเจ้าของทริป สามารถจัดการลิงก์เชิญและสิทธิ์เพื่อนได้ที่นี่",
          "You own this trip. Manage the invite link and collaborators here."
        )
      : tr(
          `ทริปแชร์ของ ${meta.ownerName || "เจ้าของทริป"} · รายการที่คุณกรอกจะระบุชื่อคุณไว้`,
          `Shared trip by ${meta.ownerName || "Trip Owner"} · Items you add will show your name.`
        );

    dom.toggleShareEnabled.checked = Boolean(meta.shareEnabled);
    dom.toggleShareEnabled.disabled = !isOwner;
    dom.shareToggleTitle.textContent = meta.shareEnabled
      ? tr("เปิดให้เพื่อนช่วยกรอก", "Allow friends to edit")
      : tr("ปิดรับการแก้ไขชั่วคราว", "Editing paused");
    dom.shareToggleSub.textContent = meta.shareEnabled
      ? tr("เพื่อนที่มีลิงก์สามารถเข้าร่วมและเพิ่มรายการได้", "Friends with the link can join and add expenses")
      : isOwner
      ? tr("เพื่อนยังดูได้แต่ไม่สามารถเข้าร่วมหรือแก้ไขเพิ่มได้", "Friends can still view, but cannot join or edit")
      : tr("เจ้าของทริปปิดรับการแก้ไขชั่วคราว", "The trip owner has paused editing");

    const inviteUrl = meta.inviteToken
      ? buildShareInviteUrl(state.sharedTripId, meta.inviteToken)
      : "";
    dom.shareInviteLinkSection.classList.toggle("hidden", !isOwner);
    dom.shareInviteLinkInput.value = inviteUrl;
    dom.btnRegenerateShareLink.classList.toggle("hidden", !isOwner);

    const collabs = Object.values(meta.collaborators || {}).sort((a, b) => {
      if (a.role === "owner" && b.role !== "owner") return -1;
      if (b.role === "owner" && a.role !== "owner") return 1;
      return (a.joinedAtMs || 0) - (b.joinedAtMs || 0);
    });
    dom.shareCollaboratorsLabel.textContent = tr(
      `ผู้มีสิทธิ์ในทริป (${collabs.length})`,
      `Collaborators (${collabs.length})`
    );
    dom.shareCollaboratorsList.innerHTML = "";

    collabs.forEach((c) => {
      const row = document.createElement("div");
      row.className = "collaborator-row";

      const av = document.createElement("div");
      av.className = "avatar-circle avatar-sm";
      applyAvatarStyle(av, c.name || c.email || "?", c.avatarUrl || "");

      const main = document.createElement("div");
      main.className = "row-main";

      const title = document.createElement("div");
      title.className = "row-title";
      const nameSpan = document.createElement("span");
      const isMe = c.uid === state.currentUser?.uid;
      nameSpan.textContent = isMe
        ? tr(`${c.name || "คุณ"} (คุณ)`, `${c.name || "You"} (You)`)
        : c.name || tr("เพื่อน", "Friend");

      const roleBadge = document.createElement("span");
      const cIsOwner = c.role === "owner" || c.uid === meta.ownerUid;
      roleBadge.className = `shared-role-badge ${cIsOwner ? "" : "role-editor"}`;
      roleBadge.textContent = cIsOwner ? tr("เจ้าของ", "Owner") : tr("ร่วมกรอก", "Editor");

      title.appendChild(nameSpan);
      title.appendChild(roleBadge);

      const sub = document.createElement("div");
      sub.className = "row-sub";
      sub.textContent = c.email || "";

      main.appendChild(title);
      if (c.email) main.appendChild(sub);

      row.appendChild(av);
      row.appendChild(main);

      if (isOwner && !cIsOwner) {
        const kickBtn = document.createElement("button");
        kickBtn.type = "button";
        kickBtn.className = "icon-btn-sm icon-btn-delete";
        kickBtn.title = tr("ถอนสิทธิ์", "Remove access");
        kickBtn.innerHTML = `<span class="material-symbols-rounded">person_remove</span>`;
        kickBtn.addEventListener("click", () =>
          removeCollaboratorFromSharedTrip(c.uid, c.name || c.email || tr("เพื่อน", "Friend"))
        );
        row.appendChild(kickBtn);
      }

      dom.shareCollaboratorsList.appendChild(row);
    });

    dom.btnLeaveSharedTrip.classList.toggle("hidden", isOwner);
  }

  function renderTripNameValidation() {
    const canEdit = canCurrentUserEditSharedTrip();
    const rawVal = dom.tripNameInput ? dom.tripNameInput.value : state.tripName;
    const isEmpty = !String(rawVal || "").trim();
    const hasChars = String(rawVal || "").length > 0;
    if (dom.tripNameInputWrap) {
      dom.tripNameInputWrap.classList.toggle("is-empty", canEdit && isEmpty);
    }
    if (dom.btnClearTripName) {
      dom.btnClearTripName.classList.toggle("hidden", !canEdit || !hasChars);
    }
    if (dom.tripNameEditIcon) {
      dom.tripNameEditIcon.classList.toggle("hidden", !canEdit || hasChars);
    }
    if (dom.tripNameWarning) {
      dom.tripNameWarning.classList.toggle("hidden", !canEdit || !isEmpty);
    }
  }

  function renderHeroSection() {
    if (document.activeElement !== dom.tripNameInput) {
      dom.tripNameInput.value = state.tripName;
    }
    if (dom.tripNameInput) {
      dom.tripNameInput.readOnly = state.isReadOnlyView;
    }
    renderTripNameValidation();
    const totalHeadcount = state.members.reduce(
      (sum, m) => sum + Math.max(1, Number(m.headcount) || 1),
      0
    );
    const totalAmount = state.expenses.reduce(
      (sum, e) => sum + Number(e.amount || 0),
      0
    );

    animateHeroTotal(totalAmount);

    dom.pillHeadcount.textContent = tr(
      `👥 ${totalHeadcount} คน`,
      `👥 ${pluralEn(totalHeadcount, "person", "people")}`
    );
    dom.pillExpenseCount.textContent = tr(
      `🧾 ${state.expenses.length} รายการ`,
      `🧾 ${pluralEn(state.expenses.length, "item")}`
    );

    if (totalHeadcount > 0 && totalAmount > 0) {
      dom.pillAvgPerPerson.textContent = tr(
        `≈ ฿${formatAmount(totalAmount / totalHeadcount)}/คน`,
        `≈ ฿${formatAmount(totalAmount / totalHeadcount)}/person`
      );
      dom.pillAvgPerPerson.classList.remove("hidden");
    } else {
      dom.pillAvgPerPerson.classList.add("hidden");
    }

    const canEditTrip = canCurrentUserEditSharedTrip();
    dom.fabAddExpense.classList.toggle("hidden", state.members.length === 0 || !canEditTrip);
  }

  function renderProfileHeader() {
    const user = state.currentUser || (!state.authResolved ? state.authHint : null);
    if (!user) {
      dom.btnSignIn.classList.remove("hidden");
      dom.userProfileWrap.classList.add("hidden");
      dom.profileDropdown.classList.add("hidden");
      if (dom.btnHomeSignIn) dom.btnHomeSignIn.classList.remove("hidden");
      if (dom.homeUserProfileWrap) dom.homeUserProfileWrap.classList.add("hidden");
      if (dom.homeProfileDropdown) dom.homeProfileDropdown.classList.add("hidden");
    } else {
      dom.btnSignIn.classList.add("hidden");
      dom.userProfileWrap.classList.remove("hidden");
      const displayName = user.displayName || user.email || tr("ผู้ใช้", "User");
      dom.userDisplayName.textContent = displayName;
      dom.userEmail.textContent = user.email || "";

      if (user.photoURL) {
        dom.userAvatarImg.src = user.photoURL;
        dom.userAvatarImg.classList.remove("hidden");
        dom.userAvatarFallback.classList.add("hidden");
      } else {
        dom.userAvatarImg.classList.add("hidden");
        dom.userAvatarFallback.classList.remove("hidden");
        applyAvatarStyle(dom.userAvatarFallback, displayName);
      }

      if (dom.btnHomeSignIn) dom.btnHomeSignIn.classList.add("hidden");
      if (dom.homeUserProfileWrap) dom.homeUserProfileWrap.classList.remove("hidden");
      if (dom.homeUserDisplayName) dom.homeUserDisplayName.textContent = displayName;
      if (dom.homeUserEmail) dom.homeUserEmail.textContent = user.email || "";
      if (dom.homeUserAvatarImg && dom.homeUserAvatarFallback) {
        if (user.photoURL) {
          dom.homeUserAvatarImg.src = user.photoURL;
          dom.homeUserAvatarImg.classList.remove("hidden");
          dom.homeUserAvatarFallback.classList.add("hidden");
        } else {
          dom.homeUserAvatarImg.classList.add("hidden");
          dom.homeUserAvatarFallback.classList.remove("hidden");
          applyAvatarStyle(dom.homeUserAvatarFallback, displayName);
        }
      }
    }
    if (state.showHomeView) {
      renderHomeView();
    }
  }

  function renderMembersSection() {
    const hasMembers = state.members.length > 0;
    dom.membersEmptyState.classList.toggle("hidden", hasMembers);
    dom.membersRowWrap.classList.toggle("hidden", !hasMembers);

    if (!hasMembers) {
      const bookCount = state.friendBook.length;
      if (bookCount > 0) {
        dom.btnEmptyAddAllBook.classList.remove("hidden");
        dom.btnEmptyAddAllBookText.textContent = tr(
          `ดึงจากสมุด (${bookCount})`,
          `From Book (${bookCount})`
        );
      } else {
        dom.btnEmptyAddAllBook.classList.add("hidden");
      }
      return;
    }

    dom.membersBubblesList.innerHTML = "";

    const canEditTrip = canCurrentUserEditSharedTrip();
    if (canEditTrip) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "member-bubble add-bubble";
      addBtn.innerHTML = `
      <div class="add-bubble-circle">
        <span class="material-symbols-rounded">add</span>
      </div>
      <span class="add-bubble-label">${tr("เพิ่ม", "Add")}</span>
      <div class="member-pp-spacer"></div>
    `;
      addBtn.addEventListener("click", openAddMemberSheet);
      dom.membersBubblesList.appendChild(addBtn);
    }

    state.members.forEach((member) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "member-bubble";

      const avatarWrap = document.createElement("div");
      avatarWrap.className = "bubble-avatar-wrap";

      const avatar = document.createElement("div");
      avatar.className = "avatar-circle avatar-bubble";
      applyAvatarStyle(avatar, member.name, member.avatarUrl);
      avatarWrap.appendChild(avatar);

      if (member.headcount > 1) {
        const badge = document.createElement("div");
        badge.className = "headcount-pill-badge";
        badge.innerHTML = `<div class="headcount-pill-inner">×${member.headcount}</div>`;
        avatarWrap.appendChild(badge);
      }

      const nameEl = document.createElement("div");
      nameEl.className = "member-bubble-name";
      nameEl.textContent = member.name;

      btn.appendChild(avatarWrap);
      btn.appendChild(nameEl);

      if (member.promptPay && member.promptPay.trim()) {
        const ppBadge = document.createElement("div");
        ppBadge.className = "member-pp-badge";
        ppBadge.innerHTML = `
          <span class="material-symbols-rounded">account_balance_wallet</span>
          <span>${tr("พร้อมเพย์", "PromptPay")}</span>
        `;
        btn.appendChild(ppBadge);
      } else {
        const spacer = document.createElement("div");
        spacer.className = "member-pp-spacer";
        btn.appendChild(spacer);
      }

      btn.addEventListener("click", () => openEditMemberSheet(member));
      dom.membersBubblesList.appendChild(btn);
    });
  }

  function renderExpensesFilterChips() {
    if (!dom.expenseFilterChips) return;
    const chips = [
      { id: "all", label: tr(`ทั้งหมด (${state.expenses.length})`, `All (${state.expenses.length})`) }
    ];

    const payerSeen = new Map();
    const recorderSeen = new Map();
    const catSeen = new Map();

    state.expenses.forEach((exp) => {
      const m = state.members.find((mem) => mem.id === exp.payerId);
      if (m) payerSeen.set(m.id, m.name);
      if (exp.createdByUid && exp.createdByName) {
        recorderSeen.set(exp.createdByUid, exp.createdByName);
      }
      const st = categoryStyleFor(exp.title, exp.category);
      catSeen.set(st.key, `${st.emoji} ${st.label}`);
    });

    payerSeen.forEach((name, id) => {
      chips.push({ id: `payer:${id}`, label: tr(`จ่าย: ${name}`, `Paid: ${name}`) });
    });
    if (recorderSeen.size > 1) {
      recorderSeen.forEach((name, uid) => {
        chips.push({ id: `recorder:${uid}`, label: tr(`บันทึก: ${name}`, `By: ${name}`) });
      });
    }
    if (catSeen.size > 1) {
      catSeen.forEach((labelText, catKey) => {
        chips.push({ id: `cat:${catKey}`, label: labelText });
      });
    }

    // Reset stale filter
    if (!chips.some((c) => c.id === state.expenseFilter)) {
      state.expenseFilter = "all";
    }

    dom.expenseFilterChips.innerHTML = "";
    chips.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `exp-filter-chip ${state.expenseFilter === c.id ? "active" : ""}`;
      btn.textContent = c.label;
      btn.addEventListener("click", () => {
        state.expenseFilter = c.id;
        renderExpensesSection();
      });
      dom.expenseFilterChips.appendChild(btn);
    });
  }

  function renderExpensesSection() {
    const hasMembers = state.members.length > 0;
    const hasExpenses = state.expenses.length > 0;
    const canEditTrip = canCurrentUserEditSharedTrip();

    dom.expensesSubtitle.textContent = hasExpenses
      ? tr(`${state.expenses.length} รายการ`, `${state.expenses.length} items`)
      : tr("จดบิลและสลิปของทริป", "Log trip bills and receipts");
    dom.btnSectionAddExpense.classList.toggle("hidden", !hasMembers || !canEditTrip);

    if (dom.expensesToolbar) {
      dom.expensesToolbar.classList.toggle("hidden", !hasExpenses);
    }
    dom.expensesEmptyState.classList.toggle("hidden", hasExpenses);
    dom.expensesList.classList.toggle("hidden", !hasExpenses);

    if (!hasExpenses) {
      dom.expensesEmptyMsg.textContent = state.isReadOnlyView
        ? tr("ยังไม่มีรายการค่าใช้จ่ายในทริปนี้", "No expenses in this trip yet")
        : !canEditTrip
        ? tr("ทริปนี้ปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip")
        : hasMembers
        ? tr('กด "+ เพิ่มรายการ" เพื่อเริ่มจดบิลและหารค่าใช้จ่าย', 'Tap "+ Add Expense" to start logging bills')
        : tr("เพิ่มสมาชิกในทริปด้านบนก่อน แล้วจึงบันทึกรายการ", "Add trip members above before logging expenses");
      dom.btnFirstExpense.classList.toggle("hidden", !hasMembers || !canEditTrip);
      if (dom.expenseFilterEmpty) dom.expenseFilterEmpty.classList.add("hidden");
      return;
    }

    renderExpensesFilterChips();

    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    const searchQ = (state.expenseSearch || "").trim().toLowerCase();
    const filter = state.expenseFilter || "all";

    let filtered = state.expenses.filter((exp) => {
      if (filter.startsWith("payer:") && exp.payerId !== filter.slice(6)) {
        return false;
      }
      if (filter.startsWith("recorder:") && exp.createdByUid !== filter.slice(9)) {
        return false;
      }
      if (filter.startsWith("cat:") && categoryStyleFor(exp.title, exp.category).key !== filter.slice(4)) {
        return false;
      }
      if (searchQ) {
        const payerName = (memberMap.get(exp.payerId)?.name || "").toLowerCase();
        const recName = (exp.createdByName || "").toLowerCase();
        const titleStr = (exp.title || "").toLowerCase();
        const dateStr = formatThaiDate(exp.dateMillis).toLowerCase();
        if (
          !titleStr.includes(searchQ) &&
          !payerName.includes(searchQ) &&
          !recName.includes(searchQ) &&
          !dateStr.includes(searchQ)
        ) {
          return false;
        }
      }
      return true;
    });

    const sortMode = state.expenseSort || "date_desc";
    filtered = [...filtered].sort((a, b) => {
      if (sortMode === "date_asc") {
        return (a.dateMillis || 0) - (b.dateMillis || 0) || (a.createdAtMs || 0) - (b.createdAtMs || 0);
      }
      if (sortMode === "amount_desc") {
        return Number(b.amount || 0) - Number(a.amount || 0);
      }
      if (sortMode === "amount_asc") {
        return Number(a.amount || 0) - Number(b.amount || 0);
      }
      // date_desc (default)
      return (b.dateMillis || 0) - (a.dateMillis || 0) || (b.createdAtMs || 0) - (a.createdAtMs || 0);
    });

    if (dom.expenseFilterEmpty) {
      dom.expenseFilterEmpty.classList.toggle("hidden", filtered.length > 0);
    }
    const isFiltering = Boolean(searchQ) || filter !== "all";
    dom.expensesSubtitle.textContent = isFiltering
      ? tr(
          `แสดง ${filtered.length}/${state.expenses.length} รายการ`,
          `Showing ${filtered.length} of ${pluralEn(state.expenses.length, "item")}`
        )
      : tr(`${state.expenses.length} รายการ`, pluralEn(state.expenses.length, "item"));
    dom.expensesList.classList.toggle("hidden", filtered.length === 0);
    if (filtered.length === 0) return;

    dom.expensesList.innerHTML = "";
    const groupByDate = sortMode === "date_desc" || sortMode === "date_asc";
    let lastDateKey = "";
    const dateTotals = new Map();
    if (groupByDate) {
      filtered.forEach((exp) => {
        const dk = toIsoDateString(exp.dateMillis);
        dateTotals.set(dk, (dateTotals.get(dk) || 0) + Number(exp.amount || 0));
      });
    }

    filtered.forEach((expense, idx) => {
      if (groupByDate) {
        const dk = toIsoDateString(expense.dateMillis);
        if (dk !== lastDateKey) {
          lastDateKey = dk;
          const grpHeader = document.createElement("div");
          grpHeader.className = "expense-date-group-header";
          const dLabel = document.createElement("span");
          dLabel.textContent = `📅 ${formatThaiDate(expense.dateMillis)}`;
          const dTotal = document.createElement("span");
          dTotal.textContent = tr(
            `รวม ฿${formatAmount(dateTotals.get(dk) || 0)}`,
            `Total ฿${formatAmount(dateTotals.get(dk) || 0)}`
          );
          grpHeader.appendChild(dLabel);
          grpHeader.appendChild(dTotal);
          dom.expensesList.appendChild(grpHeader);
        }
      }

      const style = categoryStyleFor(expense.title, expense.category);
      const payerMember = memberMap.get(expense.payerId);
      const payerName = payerMember?.name || tr("ไม่ทราบ", "Unknown");
      const participantText =
        state.members.length > 0 &&
        expense.participantIds.length === state.members.length
          ? tr(`ทุกคน (${state.members.length})`, `Everyone (${state.members.length})`)
          : expense.participantIds
              .map((id) => memberMap.get(id)?.name)
              .filter(Boolean)
              .join(", ");

      const row = document.createElement("div");
      row.className = "expense-row";

      const tile = document.createElement("div");
      tile.className = "emoji-tile";
      tile.style.backgroundColor = `${style.color}26`;
      tile.textContent = style.emoji;

      const main = document.createElement("div");
      main.className = "expense-main";

      const titleEl = document.createElement("div");
      titleEl.className = "expense-title";
      titleEl.textContent = displayTitle(expense.title);
      if (expense.splitMode === "exact" || expense.splitMode === "shares") {
        const spPill = document.createElement("span");
        spPill.className = "expense-split-pill";
        spPill.textContent =
          expense.splitMode === "exact" ? tr("ระบุยอด", "Exact") : tr("ตามหุ้น", "Shares");
        titleEl.appendChild(spPill);
      }

      const metaEl = document.createElement("div");
      metaEl.className = "expense-meta";
      metaEl.textContent = tr(
        `${formatThaiDate(expense.dateMillis)} · ${payerName} จ่าย`,
        `${formatThaiDate(expense.dateMillis)} · Paid by ${payerName}`
      );

      const partEl = document.createElement("div");
      partEl.className = "expense-participants";
      partEl.textContent = tr(`หาร: ${participantText}`, `Split: ${participantText}`);

      main.appendChild(titleEl);
      main.appendChild(metaEl);
      main.appendChild(partEl);

      if (expense.createdByName) {
        const recBadge = document.createElement("div");
        recBadge.className = "expense-recorder-badge";
        const recAv = document.createElement("div");
        recAv.className = "avatar-circle recorder-avatar";
        applyAvatarStyle(recAv, expense.createdByName, expense.createdByAvatar || "");
        const recText = document.createElement("span");
        recText.className = "expense-recorder-text";
        const isMine =
          Boolean(state.currentUser?.uid) &&
          expense.createdByUid === state.currentUser.uid;
        recText.textContent = isMine
          ? tr(`บันทึกโดย: คุณ (${expense.createdByName})`, `Added by: You (${expense.createdByName})`)
          : tr(`บันทึกโดย: ${expense.createdByName}`, `Added by: ${expense.createdByName}`);
        recBadge.appendChild(recAv);
        recBadge.appendChild(recText);
        main.appendChild(recBadge);
      }

      row.appendChild(tile);
      row.appendChild(main);

      const receiptSrc = normalizeReceiptDataUrl(expense.receiptImageBase64);
      if (receiptSrc) {
        const thumb = document.createElement("img");
        thumb.className = "receipt-thumb";
        thumb.src = receiptSrc;
        thumb.alt = tr("สลิป", "Receipt");
        thumb.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openReceiptPreviewDialog(receiptSrc);
        });
        row.appendChild(thumb);
      }

      const right = document.createElement("div");
      right.className = "expense-right";

      const amtEl = document.createElement("div");
      amtEl.className = "expense-amount";
      amtEl.textContent = `฿${formatAmount(expense.amount)}`;

      const actions = document.createElement("div");
      actions.className = "expense-actions";

      const canEditThis = canCurrentUserEditExpense(expense);
      if (canEditThis) {
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "icon-btn-sm icon-btn-edit";
        editBtn.title = tr("แก้ไขรายการ", "Edit expense");
        editBtn.innerHTML = `<span class="material-symbols-rounded">edit</span>`;
        editBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openExpenseEditorSheet(expense);
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "icon-btn-sm icon-btn-delete";
        delBtn.title = tr("ลบรายการ", "Delete expense");
        delBtn.innerHTML = `<span class="material-symbols-rounded">delete</span>`;
        delBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          requestDeleteExpense(expense.id);
        });

        actions.appendChild(editBtn);
        actions.appendChild(delBtn);
      } else {
        const viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "icon-btn-sm icon-btn-view";
        viewBtn.title = state.isReadOnlyView
          ? tr("ดูรายละเอียดรายการ", "View expense details")
          : tr(
              "ดูรายละเอียด (แก้ไขได้เฉพาะผู้บันทึกหรือเจ้าของทริป)",
              "View details (only creator or trip owner can edit)"
            );
        viewBtn.innerHTML = `<span class="material-symbols-rounded">visibility</span>`;
        viewBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openExpenseEditorSheet(expense);
        });
        actions.appendChild(viewBtn);
      }

      right.appendChild(amtEl);
      right.appendChild(actions);
      row.appendChild(right);

      row.addEventListener("click", () => openExpenseEditorSheet(expense));
      dom.expensesList.appendChild(row);

      const nextExp = filtered[idx + 1];
      const nextDiffDate =
        groupByDate && nextExp && toIsoDateString(nextExp.dateMillis) !== toIsoDateString(expense.dateMillis);
      if (nextExp && !nextDiffDate) {
        const div = document.createElement("div");
        div.className = "list-divider";
        dom.expensesList.appendChild(div);
      }
    });
  }

  function renderBalancesSection() {
    const hasBalances = state.balances.length > 0;
    dom.balancesEmptyState.classList.toggle("hidden", hasBalances);
    dom.balancesList.classList.toggle("hidden", !hasBalances);

    if (!hasBalances) return;

    dom.balancesList.innerHTML = "";
    state.balances.forEach((bal, idx) => {
      const row = document.createElement("div");
      row.className = "balance-row";

      const avatar = document.createElement("div");
      avatar.className = "avatar-circle avatar-md";
      applyAvatarStyle(avatar, bal.member.name, bal.member.avatarUrl);

      const info = document.createElement("div");
      info.className = "balance-info";

      const nameEl = document.createElement("div");
      nameEl.className = "balance-name";
      nameEl.textContent =
        bal.member.headcount > 1
          ? tr(`${bal.member.name} (${bal.member.headcount} คน)`, `${bal.member.name} (${bal.member.headcount} people)`)
          : bal.member.name;

      const subEl = document.createElement("div");
      subEl.className = "balance-sub";
      subEl.textContent = tr(
        `จ่าย ฿${formatAmount(bal.totalPaid)} · หาร ฿${formatAmount(bal.actualCost)}`,
        `Paid ฿${formatAmount(bal.totalPaid)} · Share ฿${formatAmount(bal.actualCost)}`
      );

      info.appendChild(nameEl);
      info.appendChild(subEl);

      const badge = document.createElement("span");
      if (bal.netBalance > 0.01) {
        badge.className = "balance-badge badge-positive";
        badge.textContent = tr(`ได้คืน +฿${formatAmount(bal.netBalance)}`, `Gets +฿${formatAmount(bal.netBalance)}`);
      } else if (bal.netBalance < -0.01) {
        badge.className = "balance-badge badge-negative";
        badge.textContent = tr(`จ่ายเพิ่ม ฿${formatAmount(-bal.netBalance)}`, `Owes ฿${formatAmount(-bal.netBalance)}`);
      } else {
        badge.className = "balance-badge badge-neutral";
        badge.textContent = tr("สมดุล", "Settled");
      }

      row.appendChild(avatar);
      row.appendChild(info);
      row.appendChild(badge);
      dom.balancesList.appendChild(row);

      if (idx < state.balances.length - 1) {
        const div = document.createElement("div");
        div.className = "list-divider";
        dom.balancesList.appendChild(div);
      }
    });
  }

  function isSettlementAmountChanged(status, transferAmount) {
    return (
      Boolean(status?.paid) &&
      typeof status?.paidAmount === "number" &&
      Number.isFinite(status.paidAmount) &&
      Math.abs(status.paidAmount - Number(transferAmount || 0)) > 0.05
    );
  }

  function toggleSettlementPaid(key, currentAmount = null) {
    if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }
    const prev = state.settlementStatus[key] || {};
    const transferAmt =
      typeof currentAmount === "number" && Number.isFinite(currentAmount)
        ? Number(currentAmount.toFixed(2))
        : null;
    const amountChanged =
      transferAmt !== null && isSettlementAmountChanged(prev, transferAmt);
    // If previously paid but amount changed, clicking confirms the new updated amount as Paid!
    const nextPaid = amountChanged ? true : !prev.paid;
    const me = getCurrentUserMeta();
    const updatedEntry = {
      ...prev,
      paid: nextPaid,
      paidAtMs: nextPaid ? Date.now() : 0,
      updatedByName: me.name || ""
    };
    if (nextPaid && transferAmt !== null) {
      updatedEntry.paidAmount = transferAmt;
    } else if (!nextPaid) {
      delete updatedEntry.paidAmount;
    }
    const updatedStatus = {
      ...state.settlementStatus,
      [key]: updatedEntry
    };
    state.settlementStatus = updatedStatus;
    saveActiveDraft();
    renderSettlementsSection();

    if (isSharedTripActive()) {
      syncSharedTripMetaFields({ settlementStatus: updatedStatus }).catch((err) => {
        showMessage(tr(`ซิงค์สถานะการโอนไม่สำเร็จ: ${err.message}`, `Failed to sync transfer status: ${err.message}`));
      });
    } else {
      scheduleCloudAutoSync();
    }
    showMessage(
      nextPaid
        ? amountChanged
          ? tr("✅ อัปเดตยอดโอนใหม่เป็นโอนแล้ว", "✅ Updated payment to new amount")
          : tr("✅ ทำเครื่องหมายว่าโอนแล้ว", "✅ Marked as paid")
        : tr("เปลี่ยนเป็นยังไม่โอนแล้ว", "Marked as unpaid")
    );
  }

  function renderCategoryStatsSection() {
    if (!dom.categoryStatsCard) return;
    const stats = computeCategoryStats(state.expenses);
    dom.categoryStatsCard.classList.toggle("hidden", stats.length === 0);
    if (stats.length === 0) return;

    // Largest-remainder rounding so integer percentages always sum to 100%
    const floors = stats.map((c) => Math.floor(c.percent));
    let remainder = 100 - floors.reduce((s, v) => s + v, 0);
    const byFrac = stats
      .map((c, idx) => ({ idx, frac: c.percent - floors[idx] }))
      .sort((a, b) => b.frac - a.frac);
    const roundedPcts = [...floors];
    for (let i = 0; i < remainder && i < byFrac.length; i++) {
      roundedPcts[byFrac[i].idx] += 1;
    }

    const top = stats[0];
    dom.categoryTopPill.textContent = `${top.emoji} ${top.label} (${roundedPcts[0]}%)`;
    dom.categoryTopPill.classList.remove("hidden");
    const totalSum = state.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    dom.categoryStatsSubtitle.textContent = tr(
      `แยกตาม ${stats.length} หมวดหมู่ · รวม ฿${formatAmount(totalSum)}`,
      `Across ${pluralEn(stats.length, "category", "categories")} · Total ฿${formatAmount(totalSum)}`
    );

    dom.categoryStackedBar.innerHTML = "";
    stats.forEach((cat) => {
      const seg = document.createElement("div");
      seg.className = "category-stacked-seg";
      seg.style.width = `${Math.max(2, cat.percent)}%`;
      seg.style.backgroundColor = cat.color;
      seg.title = `${cat.label}: ฿${formatAmount(cat.amount)} (${cat.percent.toFixed(1)}%)`;
      dom.categoryStackedBar.appendChild(seg);
    });

    dom.categoryStatsList.innerHTML = "";
    stats.forEach((cat, idx) => {
      const row = document.createElement("div");
      row.className = "category-stat-row";

      const em = document.createElement("div");
      em.className = "category-stat-emoji";
      em.style.backgroundColor = `${cat.color}22`;
      em.textContent = cat.emoji;

      const main = document.createElement("div");
      main.className = "category-stat-main";

      const topLine = document.createElement("div");
      topLine.className = "category-stat-top";
      const lbl = document.createElement("span");
      lbl.className = "category-stat-label";
      lbl.textContent = tr(
        `${cat.label} (${cat.count} รายการ)`,
        `${cat.label} (${pluralEn(cat.count, "item")})`
      );
      const amt = document.createElement("span");
      amt.className = "category-stat-amount";
      amt.textContent = `฿${formatAmount(cat.amount)}`;
      topLine.appendChild(lbl);
      topLine.appendChild(amt);

      const track = document.createElement("div");
      track.className = "category-stat-track";
      const fill = document.createElement("div");
      fill.className = "category-stat-fill";
      fill.style.width = `${Math.max(2, cat.percent)}%`;
      fill.style.backgroundColor = cat.color;
      track.appendChild(fill);

      main.appendChild(topLine);
      main.appendChild(track);

      const pct = document.createElement("div");
      pct.className = "category-stat-pct";
      pct.textContent = `${roundedPcts[idx]}%`;

      row.appendChild(em);
      row.appendChild(main);
      row.appendChild(pct);
      dom.categoryStatsList.appendChild(row);
    });
  }

  function renderSettlementsSection() {
    const hasSettlements = state.settlements.length > 0;
    const paidCount = state.settlements.filter((t) => {
      const st = state.settlementStatus[settlementKeyFor(t.fromMember.id, t.toMember.id)];
      return Boolean(st?.paid) && !isSettlementAmountChanged(st, t.amount);
    }).length;

    dom.settlementsSubtitle.textContent = hasSettlements
      ? tr(
          `${state.settlements.length} รายการโอน · โอนแล้ว ${paidCount}/${state.settlements.length}`,
          `${pluralEn(state.settlements.length, "transfer")} · Paid ${paidCount}/${state.settlements.length}`
        )
      : tr("เคลียร์ยอดเรียบร้อย", "All settled");

    dom.settlementsEmptyState.classList.toggle("hidden", hasSettlements);
    dom.settlementsList.classList.toggle("hidden", !hasSettlements);

    if (!hasSettlements) return;

    const canEditTrip = canCurrentUserEditSharedTrip();
    dom.settlementsList.innerHTML = "";
    state.settlements.forEach((transfer) => {
      const sKey = settlementKeyFor(transfer.fromMember.id, transfer.toMember.id);
      const status = state.settlementStatus[sKey] || {};
      const amountChanged = isSettlementAmountChanged(status, transfer.amount);
      const isFullyPaid = Boolean(status.paid) && !amountChanged;

      const box = document.createElement("div");
      box.className = `settlement-box ${isFullyPaid ? "is-paid" : ""} ${amountChanged ? "is-amount-changed" : ""}`.trim();

      const top = document.createElement("div");
      top.className = "settlement-top";

      const fromAvatar = document.createElement("div");
      fromAvatar.className = "avatar-circle avatar-sm";
      applyAvatarStyle(
        fromAvatar,
        transfer.fromMember.name,
        transfer.fromMember.avatarUrl
      );

      const arrow = document.createElement("span");
      arrow.className = "material-symbols-rounded settlement-arrow";
      arrow.textContent = "arrow_forward";

      const toAvatar = document.createElement("div");
      toAvatar.className = "avatar-circle avatar-sm";
      applyAvatarStyle(
        toAvatar,
        transfer.toMember.name,
        transfer.toMember.avatarUrl
      );

      const desc = document.createElement("div");
      desc.className = "settlement-desc";
      desc.textContent = tr(
        `${transfer.fromMember.name} โอนให้ ${transfer.toMember.name}`,
        `${transfer.fromMember.name} pays ${transfer.toMember.name}`
      );

      const amt = document.createElement("div");
      amt.className = "settlement-amount";
      amt.textContent = `฿${formatAmount(transfer.amount)}`;

      top.appendChild(fromAvatar);
      top.appendChild(arrow);
      top.appendChild(toAvatar);
      top.appendChild(desc);
      top.appendChild(amt);
      box.appendChild(top);

      const actionsBar = document.createElement("div");
      actionsBar.className = "settlement-actions-bar";

      const rawPp = (transfer.toMember.promptPay || "").trim();
      if (rawPp) {
        const ppBtn = document.createElement("button");
        ppBtn.type = "button";
        ppBtn.className = "promptpay-copy-chip";
        const ppText = document.createElement("span");
        ppText.textContent = `${tr("พร้อมเพย์", "PromptPay")} ${formatPromptPay(rawPp)}`;
        const ppIcon = document.createElement("span");
        ppIcon.className = "material-symbols-rounded";
        ppIcon.textContent = "content_copy";
        ppBtn.appendChild(ppText);
        ppBtn.appendChild(ppIcon);
        ppBtn.addEventListener("click", () => {
          copyTextToClipboard(
            rawPp,
            tr(`คัดลอกพร้อมเพย์ ${rawPp} แล้ว`, `Copied PromptPay ${rawPp}`)
          );
        });
        actionsBar.appendChild(ppBtn);

        const qrPayload = buildPromptPayPayload(rawPp, transfer.amount);
        if (qrPayload) {
          const qrBtn = document.createElement("button");
          qrBtn.type = "button";
          qrBtn.className = "settlement-chip-btn is-qr";
          qrBtn.innerHTML = `
            <span class="material-symbols-rounded">qr_code_2</span>
            <span>${tr("QR พร้อมเพย์", "PromptPay QR")}</span>
          `;
          qrBtn.addEventListener("click", () => {
            openPromptPayQrDialog(transfer, rawPp, qrPayload);
          });
          actionsBar.appendChild(qrBtn);
        }
      }

      const paidBtn = document.createElement("button");
      paidBtn.type = "button";
      paidBtn.className = `settlement-chip-btn is-paid-toggle ${isFullyPaid ? "active" : ""} ${amountChanged ? "is-mismatch" : ""}`.trim();
      paidBtn.disabled = !canEditTrip;
      const paidIcon = document.createElement("span");
      paidIcon.className = "material-symbols-rounded";
      paidIcon.textContent = isFullyPaid ? "check_circle" : amountChanged ? "warning" : "radio_button_unchecked";
      const paidLabel = document.createElement("span");
      paidLabel.textContent = isFullyPaid
        ? tr("โอนแล้ว", "Paid")
        : amountChanged
        ? tr(`ยอดเปลี่ยน (เดิม ฿${formatAmount(status.paidAmount)})`, `Amount changed (paid ฿${formatAmount(status.paidAmount)})`)
        : tr("ยังไม่โอน", "Unpaid");
      paidBtn.appendChild(paidIcon);
      paidBtn.appendChild(paidLabel);
      paidBtn.addEventListener("click", () => toggleSettlementPaid(sKey, transfer.amount));
      actionsBar.appendChild(paidBtn);

      if (canEditTrip) {
        const slipBtn = document.createElement("button");
        slipBtn.type = "button";
        slipBtn.className = "settlement-chip-btn";
        slipBtn.innerHTML = `
          <span class="material-symbols-rounded">receipt_long</span>
          <span>${status.slipUrl ? tr("เปลี่ยนสลิป", "Change Slip") : tr("แนบสลิป", "Attach Slip")}</span>
        `;
        slipBtn.addEventListener("click", () => {
          state.activeSlipSettlementKey = sKey;
          dom.settlementSlipInput.click();
        });
        actionsBar.appendChild(slipBtn);
      }

      box.appendChild(actionsBar);

      if (status.slipUrl) {
        const slipWrap = document.createElement("div");
        slipWrap.className = "settlement-slip-preview";
        const img = document.createElement("img");
        img.className = "settlement-slip-thumb";
        img.src = status.slipUrl;
        img.alt = tr("สลิปการโอน", "Transfer slip");
        img.addEventListener("click", () => openReceiptPreviewDialog(status.slipUrl));
        const txt = document.createElement("span");
        txt.className = "row-sub";
        txt.textContent = status.paidAtMs
          ? tr(`แนบสลิปแล้ว · ${formatThaiDate(status.paidAtMs)}`, `Slip attached · ${formatThaiDate(status.paidAtMs)}`)
          : tr("แนบสลิปแล้ว", "Slip attached");
        slipWrap.appendChild(img);
        slipWrap.appendChild(txt);
        box.appendChild(slipWrap);
      }

      dom.settlementsList.appendChild(box);
    });
  }

  // ============================================================================
  // 11. Bottom Sheets & Modals Logic
  // ============================================================================

  function closeAllSheets() {
    resolveAppConfirm(false);
    resolveAppPrompt(null);
    document.querySelectorAll(".sheet-backdrop, .modal-backdrop").forEach((el) => {
      el.classList.add("hidden");
    });
  }

  // --- Add Member Sheet ---
  function renderAddMemberAvatarPicker() {
    const typedName = dom.addMemberName.value.trim() || "?";
    const hasCustomPhoto = Boolean(state.addMemberAvatarDataUrl);
    applyAvatarStyle(
      dom.addMemberAvatarPreview,
      typedName,
      state.addMemberAvatarDataUrl
    );
    if (dom.btnAddMemberUploadPhotoText) {
      dom.btnAddMemberUploadPhotoText.textContent = hasCustomPhoto
        ? tr("เปลี่ยนรูป", "Change Photo")
        : tr("อัปโหลดรูป", "Upload Photo");
    }
    if (dom.btnClearAddMemberAvatar) {
      dom.btnClearAddMemberAvatar.classList.toggle("hidden", !hasCustomPhoto);
    }
  }

  function openAddMemberSheet() {
    if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }
    state.addMemberHeadcount = 1;
    state.addMemberAvatarDataUrl = "";
    dom.addMemberAvatarInput.value = "";
    dom.addMemberName.value = "";
    dom.addMemberPromptPay.value = "";
    dom.addMemberHeadcountVal.textContent = "1";
    dom.addMemberDec.disabled = true;
    dom.btnConfirmAddMember.disabled = true;
    renderAddMemberAvatarPicker();
    renderAddMemberBookSection();
    dom.sheetAddMember.classList.remove("hidden");
    setTimeout(() => dom.addMemberName.focus(), 80);
  }

  function renderAddMemberBookSection() {
    const existingNames = new Set(state.members.map((m) => m.name.toLowerCase()));
    const available = state.friendBook.filter(
      (f) => !existingNames.has(f.name.toLowerCase())
    );

    if (available.length === 0) {
      dom.addMemberFromBookSection.classList.add("hidden");
      return;
    }

    dom.addMemberFromBookSection.classList.remove("hidden");
    if (dom.addMemberGroupChips) {
      const availIds = new Set(available.map((f) => f.id));
      const nonEmptyGroups = state.friendGroups.filter((g) =>
        (g.memberIds || []).some((id) => availIds.has(id))
      );
      dom.addMemberGroupChips.classList.toggle("hidden", nonEmptyGroups.length === 0);
      dom.addMemberGroupChips.innerHTML = "";
      nonEmptyGroups.forEach((group) => {
        const availCount = (group.memberIds || []).filter((id) => availIds.has(id)).length;
        const gBtn = document.createElement("button");
        gBtn.type = "button";
        gBtn.className = "group-chip is-pull";
        const gIcon = document.createElement("span");
        gIcon.className = "material-symbols-rounded";
        gIcon.textContent = "group_add";
        const gLabel = document.createElement("span");
        gLabel.textContent = `${group.name} (${availCount})`;
        gBtn.appendChild(gIcon);
        gBtn.appendChild(gLabel);
        gBtn.addEventListener("click", () => addFriendGroupToTrip(group));
        dom.addMemberGroupChips.appendChild(gBtn);
      });
    }
    dom.addMemberBookChips.innerHTML = "";

    available.forEach((friend) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "friend-pick-chip";

      const av = document.createElement("div");
      av.className = "avatar-circle avatar-xs";
      av.style.width = "28px";
      av.style.height = "28px";
      av.style.fontSize = "12px";
      applyAvatarStyle(av, friend.name, friend.avatarUrl);

      const label = document.createElement("span");
      label.textContent = friend.name;

      const icon = document.createElement("span");
      icon.className = "material-symbols-rounded";
      icon.textContent = "add";

      chip.appendChild(av);
      chip.appendChild(label);
      chip.appendChild(icon);

      chip.addEventListener("click", () => {
        addMemberToTrip(
          friend.name,
          friend.promptPay,
          1,
          false,
          friend.avatarUrl || ""
        );
        renderAddMemberBookSection();
      });

      dom.addMemberBookChips.appendChild(chip);
    });
  }

  // --- Edit Member Sheet ---
  function renderEditMemberAvatarPicker() {
    const currentName = dom.editMemberName.value.trim() || "?";
    const hasPhoto = Boolean(state.editMemberAvatarDataUrl);
    applyAvatarStyle(
      dom.editMemberAvatar,
      currentName,
      state.editMemberAvatarDataUrl
    );
    if (dom.btnEditMemberUploadPhotoText) {
      dom.btnEditMemberUploadPhotoText.textContent = hasPhoto
        ? tr("เปลี่ยนรูป", "Change Photo")
        : tr("อัปโหลดรูป", "Upload Photo");
    }
    if (dom.btnClearEditMemberAvatar) {
      dom.btnClearEditMemberAvatar.classList.toggle("hidden", !hasPhoto);
    }
  }

  function openEditMemberSheet(member) {
    if (state.isReadOnlyView) return;
    if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }
    state.editingMemberId = member.id;
    dom.btnRemoveMember.classList.toggle(
      "hidden",
      isSharedTripActive() && !isCurrentUserTripOwner()
    );
    state.editMemberHeadcount = Math.max(1, Number(member.headcount) || 1);
    state.editMemberAvatarDataUrl = member.avatarUrl || "";
    dom.editMemberAvatarInput.value = "";
    dom.editMemberTitle.textContent = member.name;
    dom.editMemberName.value = member.name;
    dom.editMemberPromptPay.value = member.promptPay || "";
    dom.editMemberHeadcountVal.textContent = String(state.editMemberHeadcount);
    dom.editMemberDec.disabled = state.editMemberHeadcount <= 1;
    dom.btnSaveMember.disabled = !member.name.trim();
    renderEditMemberAvatarPicker();
    dom.sheetEditMember.classList.remove("hidden");
  }

  // --- Expense Editor Sheet ---
  function getEffectiveFormCategoryKey() {
    if (state.expenseFormCategory && CATEGORY_BY_KEY.has(state.expenseFormCategory)) {
      return state.expenseFormCategory;
    }
    const typed = dom.expenseTitleInput?.value?.trim() || "";
    return typed ? detectCategoryKey(typed) : "";
  }

  function renderCategoryPresetSelection() {
    if (!dom.expenseCategoryPresets) return;
    const activeKey = getEffectiveFormCategoryKey();
    dom.expenseCategoryPresets.querySelectorAll(".preset-chip").forEach((chip) => {
      chip.classList.toggle("selected", chip.dataset.categoryKey === activeKey);
    });
    if (dom.expenseTitleInput) {
      dom.expenseTitleInput.placeholder = activeKey
        ? getCategoryDisplayPlaceholder(activeKey)
        : tr("เช่น ค่าอาหาร, ค่าน้ำมัน, ที่พัก", "e.g., Food, Gas, Hotel");
    }
  }

  function initCategoryPresets() {
    dom.expenseCategoryPresets.innerHTML = "";
    DEFAULT_EXPENSE_CATEGORIES.forEach((cat) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "preset-chip";
      chip.dataset.categoryKey = cat.key;
      chip.textContent = `${cat.emoji} ${getCategoryDisplayLabel(cat.key, cat.label)}`;
      chip.addEventListener("click", () => {
        state.expenseFormCategory = cat.key;
        renderCategoryPresetSelection();
        validateExpenseSheetForm();
      });
      dom.expenseCategoryPresets.appendChild(chip);
    });
  }

  function openExpenseEditorSheet(editingExpense = null) {
    if (state.members.length === 0) {
      showMessage(tr("กรุณาเพิ่มสมาชิกในทริปก่อนเพิ่มรายการ", "Please add trip members before adding expenses."));
      return;
    }

    const isEdit = Boolean(editingExpense);
    if (!isEdit && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }

    const isReadOnly = isEdit && !canCurrentUserEditExpense(editingExpense);
    state.editingExpenseId = isEdit ? editingExpense.id : null;

    dom.expenseSheetTitle.textContent = isReadOnly
      ? tr("รายละเอียดรายการค่าใช้จ่าย", "Expense Details")
      : isEdit
      ? tr("แก้ไขรายการค่าใช้จ่าย", "Edit Expense")
      : tr("เพิ่มรายการค่าใช้จ่าย", "Add Expense");
    dom.expenseSheetSubtitle.textContent = isReadOnly
      ? tr("ดูข้อมูลรายการค่าใช้จ่าย", "View expense details")
      : isEdit
      ? tr("แก้ไขชื่อ ยอดเงิน คนจ่าย หรือผู้ร่วมหาร", "Edit title, amount, payer, or split")
      : tr("เลือกหมวดหมู่ ใส่ยอดเงิน และเลือกคนร่วมหาร", "Pick category, enter amount, and choose participants");

    // Audit strip (who recorded / updated)
    if (isEdit && editingExpense.createdByName) {
      dom.expenseAuditStrip.classList.remove("hidden");
      applyAvatarStyle(
        dom.expenseAuditAvatar,
        editingExpense.createdByName,
        editingExpense.createdByAvatar || ""
      );
      const isMine =
        Boolean(state.currentUser?.uid) &&
        editingExpense.createdByUid === state.currentUser.uid;
      dom.expenseAuditLine.textContent = isMine
        ? tr(`บันทึกโดย: คุณ (${editingExpense.createdByName})`, `Added by: You (${editingExpense.createdByName})`)
        : tr(`บันทึกโดย: ${editingExpense.createdByName}`, `Added by: ${editingExpense.createdByName}`);
      if (
        editingExpense.updatedByName &&
        editingExpense.updatedAtMs &&
        editingExpense.updatedAtMs > (editingExpense.createdAtMs || 0) + 1000
      ) {
        dom.expenseAuditSub.textContent = tr(
          `แก้ไขล่าสุดโดย: ${editingExpense.updatedByName}`,
          `Last edited by: ${editingExpense.updatedByName}`
        );
        dom.expenseAuditSub.classList.remove("hidden");
      } else {
        dom.expenseAuditSub.classList.add("hidden");
      }
    } else {
      dom.expenseAuditStrip.classList.add("hidden");
    }

    dom.expenseReadOnlyNotice.classList.toggle("hidden", !isReadOnly);
    if (isReadOnly) {
      dom.expenseReadOnlyNoticeText.textContent = state.isReadOnlyView
        ? tr(
            "กำลังดูผ่านลิงก์ดูอย่างเดียว (ไม่สามารถแก้ไขข้อมูลได้)",
            "Viewing via read-only link (editing disabled)."
          )
        : !canCurrentUserEditSharedTrip()
        ? tr(
            "เจ้าของทริปปิดรับการแก้ไขชั่วคราว (ดูได้อย่างเดียว)",
            "Editing is temporarily paused by the trip owner (view only)."
          )
        : tr(
            `แก้ไขหรือลบได้เฉพาะผู้บันทึก (${editingExpense.createdByName || "เจ้าของรายการ"}) หรือเจ้าของทริป`,
            `Only the creator (${editingExpense.createdByName || "Owner"}) or trip owner can edit or delete this.`
          );
    }

    dom.expenseTitleInput.value = isEdit ? editingExpense.title : "";
    dom.expenseAmountInput.value = isEdit ? String(editingExpense.amount) : "";
    state.expenseFormCategory =
      isEdit && editingExpense.category && CATEGORY_BY_KEY.has(editingExpense.category)
        ? editingExpense.category
        : "";
    renderCategoryPresetSelection();
    dom.expenseTitleInput.disabled = isReadOnly;
    dom.expenseAmountInput.disabled = isReadOnly;
    dom.expenseDateInput.disabled = isReadOnly;
    dom.btnSelectAllParticipants.disabled = isReadOnly;
    dom.btnClearParticipants.disabled = isReadOnly;
    dom.btnAttachReceipt.disabled = isReadOnly;
    dom.btnRemoveReceipt.disabled = isReadOnly;
    dom.expenseCategoryPresets.classList.toggle("hidden", isReadOnly);

    state.expenseFormDateMillis = isEdit ? editingExpense.dateMillis : Date.now();
    dom.expenseDateInput.value = toIsoDateString(state.expenseFormDateMillis);
    dom.expenseDateDisplay.textContent = formatThaiDate(state.expenseFormDateMillis);

    const validMemberIds = new Set(state.members.map((m) => m.id));
    state.expenseFormPayerId =
      isEdit && validMemberIds.has(editingExpense.payerId)
        ? editingExpense.payerId
        : state.members[0]?.id || "";

    if (isEdit) {
      const filtered = (editingExpense.participantIds || []).filter((id) =>
        validMemberIds.has(id)
      );
      state.expenseFormParticipants = new Set(filtered);
      state.expenseFormSplitMode =
        editingExpense.splitMode === "exact" || editingExpense.splitMode === "shares"
          ? editingExpense.splitMode
          : "headcount";
      const loadedValues =
        editingExpense.splitValues && typeof editingExpense.splitValues === "object"
          ? { ...editingExpense.splitValues }
          : {};
      state.expenseFormExactValues =
        state.expenseFormSplitMode === "exact" ? loadedValues : {};
      state.expenseFormShareValues =
        state.expenseFormSplitMode === "shares" ? loadedValues : {};
    } else {
      state.expenseFormParticipants = new Set(state.members.map((m) => m.id));
      state.expenseFormSplitMode = "headcount";
      state.expenseFormExactValues = {};
      state.expenseFormShareValues = {};
    }

    state.expenseFormReceiptDataUrl = isEdit
      ? normalizeReceiptDataUrl(editingExpense.receiptImageBase64)
      : null;
    state.expenseFormReceiptFile = null;
    dom.expenseReceiptInput.value = "";

    dom.expenseAddActions.classList.toggle("hidden", isEdit || isReadOnly);
    dom.expenseEditActions.classList.toggle("hidden", !isEdit || isReadOnly);

    renderExpenseEditorPayerChips();
    renderExpenseEditorParticipantChips();
    renderCustomSplitSection();
    renderExpenseEditorReceiptThumb();
    validateExpenseSheetForm();

    dom.sheetExpenseEditor.classList.remove("hidden");
  }

  function renderExpenseEditorPayerChips() {
    const isReadOnly =
      Boolean(state.editingExpenseId) &&
      !canCurrentUserEditExpense(
        state.expenses.find((e) => e.id === state.editingExpenseId)
      );
    dom.expensePayerChips.innerHTML = "";
    state.members.forEach((member) => {
      const selected = member.id === state.expenseFormPayerId;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `filter-chip ${selected ? "selected" : ""}`;
      chip.disabled = isReadOnly;

      const av = document.createElement("div");
      av.className = "avatar-circle avatar-xs";
      applyAvatarStyle(av, member.name, member.avatarUrl);

      const label = document.createElement("span");
      label.textContent = member.name;

      chip.appendChild(av);
      chip.appendChild(label);

      chip.addEventListener("click", () => {
        if (isReadOnly) return;
        state.expenseFormPayerId = member.id;
        renderExpenseEditorPayerChips();
        validateExpenseSheetForm();
      });

      dom.expensePayerChips.appendChild(chip);
    });
  }

  function renderExpenseEditorParticipantChips() {
    const isReadOnly =
      Boolean(state.editingExpenseId) &&
      !canCurrentUserEditExpense(
        state.expenses.find((e) => e.id === state.editingExpenseId)
      );
    dom.expenseParticipantsLabel.textContent = tr(
      `ใครร่วมหารบ้าง? (${state.expenseFormParticipants.size}/${state.members.length})`,
      `Split among (${state.expenseFormParticipants.size}/${state.members.length})`
    );
    dom.expenseParticipantChips.innerHTML = "";

    state.members.forEach((member) => {
      const isSelected = state.expenseFormParticipants.has(member.id);
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `filter-chip ${isSelected ? "selected" : ""}`;
      chip.disabled = isReadOnly;

      const av = document.createElement("div");
      av.className = "avatar-circle avatar-xs";
      applyAvatarStyle(av, member.name, member.avatarUrl);
      chip.appendChild(av);

      const label = document.createElement("span");
      label.textContent =
        member.headcount > 1 ? `${member.name} (${member.headcount})` : member.name;
      chip.appendChild(label);

      if (isSelected) {
        const check = document.createElement("span");
        check.className = "material-symbols-rounded";
        check.textContent = "check";
        chip.appendChild(check);
      }

      chip.addEventListener("click", () => {
        if (isReadOnly) return;
        if (state.expenseFormParticipants.has(member.id)) {
          state.expenseFormParticipants.delete(member.id);
        } else {
          state.expenseFormParticipants.add(member.id);
        }
        renderExpenseEditorParticipantChips();
        renderCustomSplitSection();
        validateExpenseSheetForm();
      });

      dom.expenseParticipantChips.appendChild(chip);
    });
  }

  function renderExpenseEditorReceiptThumb() {
    const hasReceipt = Boolean(state.expenseFormReceiptDataUrl);
    const isReadOnly = getExpenseFormReadOnlyFlag();
    dom.btnAttachReceipt.classList.toggle("hidden", isReadOnly);
    dom.btnAttachReceiptText.textContent = hasReceipt
      ? tr("เปลี่ยนรูปสลิป", "Change Receipt")
      : tr("แนบสลิป / ใบเสร็จ", "Attach Receipt / Slip");
    dom.expenseReceiptThumbWrap.classList.toggle("hidden", !hasReceipt);
    if (dom.btnRemoveReceipt) {
      dom.btnRemoveReceipt.classList.toggle("hidden", isReadOnly);
    }
    if (hasReceipt) {
      dom.expenseReceiptThumbImg.src = state.expenseFormReceiptDataUrl;
    }
  }

  function getExpenseFormReadOnlyFlag() {
    return (
      Boolean(state.editingExpenseId) &&
      !canCurrentUserEditExpense(
        state.expenses.find((e) => e.id === state.editingExpenseId)
      )
    );
  }

  function getDefaultShareWeight(member) {
    return Math.max(1, Number(member?.headcount) || 1);
  }

  function getEffectiveExactValue(id) {
    const raw = state.expenseFormExactValues[id];
    if (raw === undefined || raw === null || raw === "") return 0;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  function getEffectiveShareValue(id, memberMap) {
    const raw = state.expenseFormShareValues[id];
    if (raw !== undefined && raw !== null && raw !== "") {
      const num = Number(raw);
      return Number.isFinite(num) && num > 0 ? num : 0;
    }
    return getDefaultShareWeight(memberMap?.get(id));
  }

  function getSuggestedExactPlaceholder(idx, count, billAmt) {
    if (!Number.isFinite(billAmt) || billAmt <= 0 || count <= 0) return "0.00";
    const base = Math.floor((billAmt / count) * 100) / 100;
    const remainder = Math.round((billAmt - base * count) * 100) / 100;
    const val = idx === 0 ? Math.round((base + remainder) * 100) / 100 : base;
    return val % 1 === 0 ? String(val) : val.toFixed(2);
  }

  function updateCustomSplitSummaryOnly() {
    if (!dom.customSplitSummary) return;
    const mode = state.expenseFormSplitMode;
    const billAmt = parseFloat(dom.expenseAmountInput.value) || 0;
    const participantIds = Array.from(state.expenseFormParticipants);
    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    if (mode === "exact") {
      // Keep suggested equal-amount placeholders fresh when bill total changes
      participantIds.forEach((id, idx) => {
        const inpEl = dom.customSplitInputsList?.querySelector(`[data-exact-input="${id}"]`);
        if (inpEl) {
          inpEl.placeholder = getSuggestedExactPlaceholder(idx, participantIds.length, billAmt);
        }
      });
      const assigned = participantIds.reduce(
        (sum, id) => sum + getEffectiveExactValue(id),
        0
      );
      const diff = billAmt - assigned;
      if (billAmt <= 0) {
        dom.customSplitSummary.textContent = tr(
          `รวมที่กรอก: ฿${formatAmount(assigned)}`,
          `Entered total: ฿${formatAmount(assigned)}`
        );
        dom.customSplitSummary.className = "custom-split-summary";
      } else if (Math.abs(diff) <= 0.05) {
        dom.customSplitSummary.textContent = tr(
          `✅ ครบยอดบิลแล้ว (฿${formatAmount(assigned)})`,
          `✅ Matches bill total (฿${formatAmount(assigned)})`
        );
        dom.customSplitSummary.className = "custom-split-summary is-ok";
      } else if (diff > 0) {
        dom.customSplitSummary.textContent = tr(
          `ยังเหลือต้องระบุอีก ฿${formatAmount(diff)}`,
          `Remaining to assign: ฿${formatAmount(diff)}`
        );
        dom.customSplitSummary.className = "custom-split-summary is-error";
      } else {
        dom.customSplitSummary.textContent = tr(
          `เกินยอดบิลไป ฿${formatAmount(-diff)}`,
          `Exceeds bill by ฿${formatAmount(-diff)}`
        );
        dom.customSplitSummary.className = "custom-split-summary is-error";
      }
    } else if (mode === "shares") {
      const totalShares = participantIds.reduce(
        (sum, id) => sum + getEffectiveShareValue(id, memberMap),
        0
      );
      if (totalShares <= 0) {
        dom.customSplitSummary.textContent = tr(
          "กรุณาระบุหุ้นอย่างน้อย 1 คน",
          "Please enter shares for at least 1 person"
        );
        dom.customSplitSummary.className = "custom-split-summary is-error";
      } else {
        dom.customSplitSummary.textContent = tr(
          `รวมทั้งหมด ${formatAmount(totalShares)} หุ้น`,
          `Total ${formatAmount(totalShares)} shares`
        );
        dom.customSplitSummary.className = "custom-split-summary is-ok";
      }
      // Refresh previews
      participantIds.forEach((id) => {
        const prevEl = dom.customSplitInputsList?.querySelector(`[data-share-preview="${id}"]`);
        if (prevEl) {
          const w = getEffectiveShareValue(id, memberMap);
          prevEl.textContent =
            billAmt > 0 && totalShares > 0
              ? `฿${formatAmount(billAmt * (w / totalShares))}`
              : "";
        }
      });
    }
    updateCustomSplitClearButtonState();
  }

  function hasAnyCustomSplitValue() {
    const mode = state.expenseFormSplitMode;
    const ids = Array.from(state.expenseFormParticipants);
    const activeMap = mode === "exact" ? state.expenseFormExactValues : state.expenseFormShareValues;
    return ids.some((id) => {
      const v = activeMap[id];
      return v !== undefined && v !== null && String(v).trim() !== "";
    });
  }

  function updateCustomSplitClearButtonState() {
    if (!dom.btnClearCustomSplit) return;
    const isReadOnly = getExpenseFormReadOnlyFlag();
    dom.btnClearCustomSplit.classList.toggle("hidden", isReadOnly);
    dom.btnClearCustomSplit.disabled = isReadOnly || !hasAnyCustomSplitValue();
  }

  function clearCustomSplitValues() {
    if (getExpenseFormReadOnlyFlag()) return;
    const mode = state.expenseFormSplitMode;
    if (mode === "exact") {
      state.expenseFormExactValues = {};
    } else if (mode === "shares") {
      state.expenseFormShareValues = {};
    }
    renderCustomSplitSection();
    validateExpenseSheetForm();
  }

  function distributeEvenlyInCustomSplit() {
    const mode = state.expenseFormSplitMode;
    const ids = Array.from(state.expenseFormParticipants);
    if (ids.length === 0) return;
    if (mode === "exact") {
      const billAmt = parseFloat(dom.expenseAmountInput.value) || 0;
      const base = Math.floor((billAmt / ids.length) * 100) / 100;
      let remainder = Math.round((billAmt - base * ids.length) * 100) / 100;
      ids.forEach((id, idx) => {
        const val = idx === 0 ? Math.round((base + remainder) * 100) / 100 : base;
        state.expenseFormExactValues[id] = billAmt > 0 ? val : "";
      });
    } else if (mode === "shares") {
      ids.forEach((id) => {
        const m = state.members.find((mem) => mem.id === id);
        state.expenseFormShareValues[id] = getDefaultShareWeight(m);
      });
    }
    renderCustomSplitSection();
    validateExpenseSheetForm();
  }

  function renderCustomSplitSection() {
    if (!dom.expenseSplitModeTabs || !dom.expenseCustomSplitBox) return;
    const isReadOnly = getExpenseFormReadOnlyFlag();
    const mode = state.expenseFormSplitMode || "headcount";

    dom.expenseSplitModeTabs.querySelectorAll(".split-mode-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.splitMode === mode);
      btn.disabled = isReadOnly;
    });

    const participantIds = Array.from(state.expenseFormParticipants);
    const showBox = (mode === "exact" || mode === "shares") && participantIds.length > 0;
    dom.expenseCustomSplitBox.classList.toggle("hidden", !showBox);
    if (!showBox) return;

    dom.customSplitHelpText.textContent =
      mode === "exact"
        ? tr("ระบุยอดเงิน (฿) ของแต่ละคนให้ครบยอดรวมบิล", "Enter each person's exact amount (฿) to match the bill total")
        : tr("ระบุจำนวนหุ้น/สัดส่วนของแต่ละคน (เว้นว่าง = ใช้ค่าเทาเริ่มต้น)", "Enter each person's share weight (blank = uses gray default)");
    dom.btnSplitEvenly.classList.toggle("hidden", isReadOnly);
    dom.btnSplitEvenly.textContent =
      mode === "exact"
        ? tr("แบ่งเท่าๆ กัน", "Split evenly")
        : tr("ใช้ค่าเริ่มต้น", "Reset defaults");
    updateCustomSplitClearButtonState();
    dom.customSplitInputsList.innerHTML = "";

    const billAmt = parseFloat(dom.expenseAmountInput.value) || 0;
    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    const activeMap = mode === "exact" ? state.expenseFormExactValues : state.expenseFormShareValues;

    participantIds.forEach((id, idx) => {
      const m = memberMap.get(id);
      if (!m) return;

      const row = document.createElement("div");
      row.className = "custom-split-row";

      const av = document.createElement("div");
      av.className = "avatar-circle avatar-xs";
      applyAvatarStyle(av, m.name, m.avatarUrl);

      const nameEl = document.createElement("span");
      nameEl.className = "custom-split-name";
      nameEl.textContent = m.name;

      const previewEl = document.createElement("span");
      previewEl.className = "custom-split-preview";
      previewEl.dataset.sharePreview = id;

      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = "custom-split-input";
      inp.min = "0";
      inp.step = "any";
      inp.inputMode = "decimal";
      inp.setAttribute("enterkeyhint", "done");
      inp.disabled = isReadOnly;
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          inp.blur();
        }
      });
      if (mode === "exact") {
        inp.dataset.exactInput = id;
        inp.placeholder = getSuggestedExactPlaceholder(idx, participantIds.length, billAmt);
      } else {
        inp.dataset.shareInput = id;
        inp.placeholder = String(getDefaultShareWeight(m));
      }
      const val = activeMap[id];
      inp.value = val !== undefined && val !== null && val !== "" ? String(val) : "";
      inp.addEventListener("input", () => {
        const rawStr = inp.value.trim();
        if (rawStr === "") {
          delete activeMap[id];
        } else {
          const parsed = parseFloat(rawStr);
          activeMap[id] = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
        }
        updateCustomSplitSummaryOnly();
        validateExpenseSheetForm();
      });

      row.appendChild(av);
      row.appendChild(nameEl);
      if (mode === "shares") row.appendChild(previewEl);
      row.appendChild(inp);
      dom.customSplitInputsList.appendChild(row);
    });

    updateCustomSplitSummaryOnly();
  }

  function validateExpenseSheetForm() {
    const title = dom.expenseTitleInput.value.trim();
    const amount = parseFloat(dom.expenseAmountInput.value);
    const participantIds = Array.from(state.expenseFormParticipants);
    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    let splitValid = true;
    if (state.expenseFormSplitMode === "exact" && participantIds.length > 0 && Number.isFinite(amount) && amount > 0) {
      const assigned = participantIds.reduce(
        (sum, id) => sum + getEffectiveExactValue(id),
        0
      );
      splitValid = Math.abs(amount - assigned) <= 0.05;
    } else if (state.expenseFormSplitMode === "shares" && participantIds.length > 0) {
      const totalShares = participantIds.reduce(
        (sum, id) => sum + getEffectiveShareValue(id, memberMap),
        0
      );
      splitValid = totalShares > 0;
    }

    const canSave =
      !state.isUploadingReceipt &&
      !state.isSavingExpense &&
      state.members.length > 0 &&
      title.length > 0 &&
      Number.isFinite(amount) &&
      amount > 0 &&
      Boolean(state.expenseFormPayerId) &&
      participantIds.length > 0 &&
      splitValid;

    dom.btnSubmitNewExpense.disabled = !canSave;
    dom.btnUpdateEditingExpense.disabled = !canSave;
    return canSave;
  }

  async function saveExpenseFromSheet() {
    if (state.isSavingExpense) return;
    if (!validateExpenseSheetForm()) return;
    state.isSavingExpense = true;
    try {
    const isEdit = Boolean(state.editingExpenseId);
    const existingItem = isEdit
      ? state.expenses.find((item) => item.id === state.editingExpenseId)
      : null;
    if (isEdit && existingItem && !canCurrentUserEditExpense(existingItem)) {
      showMessage(tr("คุณไม่มีสิทธิ์แก้ไขรายการนี้", "You do not have permission to edit this expense."));
      return;
    }
    if (!isEdit && !canCurrentUserEditSharedTrip()) {
      showMessage(tr("ทริปนี้ปิดรับการแก้ไขชั่วคราว", "Editing is temporarily paused for this trip."));
      return;
    }

    const title = dom.expenseTitleInput.value.trim();
    const amount = parseFloat(dom.expenseAmountInput.value);
    const participantIds = Array.from(state.expenseFormParticipants);
    const me = getCurrentUserMeta();
    const nowMs = Date.now();

    let finalReceiptUrl = state.expenseFormReceiptDataUrl || null;

    if (
      state.expenseFormReceiptFile &&
      state.expenseFormReceiptDataUrl &&
      state.currentUser &&
      storage
    ) {
      state.isUploadingReceipt = true;
      dom.btnSubmitNewExpense.disabled = true;
      dom.btnUpdateEditingExpense.disabled = true;
      try {
        const fileName = `receipt_${Date.now()}.jpg`;
        const storagePath = isSharedTripActive()
          ? `receipts/sharedTrips/${state.sharedTripId}/${fileName}`
          : `receipts/${state.currentUser.uid}/${fileName}`;
        const uploadedUrl = await tryUploadImageToStorage(
          storagePath,
          state.expenseFormReceiptDataUrl
        );
        finalReceiptUrl = uploadedUrl || state.expenseFormReceiptDataUrl;
      } finally {
        state.isUploadingReceipt = false;
      }
    }

    let receiptSkippedForSize = false;
    if (
      !isSharedTripActive() &&
      state.currentUser &&
      finalReceiptUrl &&
      finalReceiptUrl.startsWith("data:")
    ) {
      const simulatedExpenses = isEdit && existingItem
        ? state.expenses.map((item) =>
            item.id === state.editingExpenseId
              ? { ...item, title, amount, receiptImageBase64: finalReceiptUrl }
              : item
          )
        : [
            ...state.expenses,
            {
              id: "tmp",
              title,
              amount,
              payerId: state.expenseFormPayerId,
              participantIds,
              receiptImageBase64: finalReceiptUrl
            }
          ];
      if (
        estimatePersonalTripBytes(
          state.members,
          simulatedExpenses,
          state.settlementStatus
        ) > FIRESTORE_SAFE_DOC_BYTES
      ) {
        finalReceiptUrl = isEdit && existingItem ? existingItem.receiptImageBase64 || null : null;
        receiptSkippedForSize = true;
      }
    }

    const splitMode =
      state.expenseFormSplitMode === "exact" || state.expenseFormSplitMode === "shares"
        ? state.expenseFormSplitMode
        : "headcount";
    const splitValues = {};
    const memberMapForSave = new Map(state.members.map((m) => [m.id, m]));
    if (splitMode === "exact") {
      participantIds.forEach((id) => {
        splitValues[id] = getEffectiveExactValue(id);
      });
    } else if (splitMode === "shares") {
      participantIds.forEach((id) => {
        splitValues[id] = getEffectiveShareValue(id, memberMapForSave);
      });
    }

    const finalCategory =
      state.expenseFormCategory && CATEGORY_BY_KEY.has(state.expenseFormCategory)
        ? state.expenseFormCategory
        : detectCategoryKey(title);

    let savedExpense = null;
    if (isEdit && existingItem) {
      savedExpense = {
        ...existingItem,
        title,
        amount,
        dateMillis: state.expenseFormDateMillis,
        payerId: state.expenseFormPayerId,
        participantIds,
        splitMode,
        splitValues,
        category: finalCategory,
        receiptImageBase64: finalReceiptUrl,
        updatedByUid: me.uid || existingItem.updatedByUid || "",
        updatedByName: me.name || existingItem.updatedByName || "",
        updatedByAvatar: me.avatarUrl || existingItem.updatedByAvatar || "",
        updatedAtMs: nowMs
      };
      state.expenses = state.expenses.map((item) =>
        item.id === state.editingExpenseId ? savedExpense : item
      );
      showMessage(
        receiptSkippedForSize
          ? tr(
              `แก้ไข "${title}" แล้ว แต่ไม่ได้เพิ่มรูปสลิปเพราะทริปนี้ใกล้เต็ม 1 MB (ขีดจำกัด Firestore ฟรี)`,
              `Updated "${title}", but skipped receipt image because this trip is near Firestore's 1 MB free-tier limit.`
            )
          : tr(`แก้ไขรายการ "${title}" เรียบร้อยแล้ว!`, `Updated "${title}"!`)
      );
    } else {
      savedExpense = {
        id: generateId("exp_"),
        title,
        amount,
        dateMillis: state.expenseFormDateMillis,
        payerId: state.expenseFormPayerId,
        participantIds,
        splitMode,
        splitValues,
        category: finalCategory,
        receiptImageBase64: finalReceiptUrl,
        createdByUid: me.uid || "",
        createdByName: me.name || "",
        createdByEmail: me.email || "",
        createdByAvatar: me.avatarUrl || "",
        createdAtMs: nowMs,
        updatedByUid: "",
        updatedByName: "",
        updatedByAvatar: "",
        updatedAtMs: nowMs
      };
      state.expenses = [...state.expenses, savedExpense];
      showMessage(
        receiptSkippedForSize
          ? tr(
              `เพิ่ม "${title}" แล้ว แต่ไม่ได้แนบรูปสลิปเพราะทริปนี้ใกล้เต็ม 1 MB (ขีดจำกัด Firestore ฟรี)`,
              `Added "${title}", but skipped receipt image because this trip is near Firestore's 1 MB free-tier limit.`
            )
          : tr(`เพิ่มรายการ "${title}" เรียบร้อย!`, `Added "${title}"!`)
      );
    }

    dom.sheetExpenseEditor.classList.add("hidden");
    recalculateState();

    if (isSharedTripActive() && savedExpense) {
      try {
        await saveSharedExpenseToCloud(savedExpense, !isEdit);
      } catch (err) {
        showMessage(tr(`ซิงค์รายการขึ้น Cloud ไม่สำเร็จ: ${err.message}`, `Failed to sync expense: ${err.message}`));
      }
    }
    } finally {
      state.isSavingExpense = false;
    }
  }

  function requestDeleteExpense(expenseId) {
    const target = state.expenses.find((e) => e.id === expenseId);
    if (!target) return;
    if (!canCurrentUserEditExpense(target)) {
      showMessage(tr("ลบได้เฉพาะผู้บันทึกรายการนี้หรือเจ้าของทริป", "Only the creator or trip owner can delete this item."));
      return;
    }
    state.pendingDeleteExpenseId = expenseId;
    if (dom.deleteExpText) {
      dom.deleteExpText.textContent = tr(
        `ต้องการลบรายการ "${displayTitle(target.title)}" (฿${formatAmount(target.amount)}) หรือไม่? หลังลบสามารถกด "เลิกทำ" ได้ทันที`,
        `Delete "${displayTitle(target.title)}" (฿${formatAmount(target.amount)})? You can tap "Undo" right after.`
      );
    }
    dom.dialogDeleteExpenseConfirm.classList.remove("hidden");
  }

  function removeExpense(expenseId) {
    const targetIndex = state.expenses.findIndex((e) => e.id === expenseId);
    if (targetIndex < 0) return;
    const target = state.expenses[targetIndex];
    if (!canCurrentUserEditExpense(target)) {
      showMessage(tr("ลบได้เฉพาะผู้บันทึกรายการนี้หรือเจ้าของทริป", "Only the creator or trip owner can delete this item."));
      return;
    }
    const backup = { ...target };
    const wasShared = isSharedTripActive();
    state.expenses = state.expenses.filter((e) => e.id !== expenseId);
    recalculateState();
    if (wasShared) {
      deleteSharedExpenseFromCloud(expenseId).catch((err) => {
        showMessage(tr(`ลบรายการบน Cloud ไม่สำเร็จ: ${err.message}`, `Failed to delete on Cloud: ${err.message}`));
      });
    }

    showMessage(tr(`ลบ "${displayTitle(backup.title)}" แล้ว`, `Deleted "${displayTitle(backup.title)}"`), {
      actionLabel: tr("เลิกทำ", "Undo"),
      duration: 10000,
      onAction: async () => {
        const next = [...state.expenses];
        next.splice(Math.min(targetIndex, next.length), 0, backup);
        state.expenses = next;
        recalculateState();
        if (wasShared && isSharedTripActive()) {
          try {
            await saveSharedExpenseToCloud(backup, true);
          } catch (err) {
            showMessage(tr(`กู้คืนบน Cloud ไม่สำเร็จ: ${err.message}`, `Failed to restore on Cloud: ${err.message}`));
          }
        }
        showMessage(tr(`กู้คืนรายการ "${displayTitle(backup.title)}" เรียบร้อย!`, `Restored "${displayTitle(backup.title)}"!`));
      }
    });
  }

  // --- PromptPay QR Dialog ---
  function openPromptPayQrDialog(transfer, rawPromptPay, payload) {
    if (typeof window.qrcode !== "function") {
      showMessage(tr("ไม่สามารถโหลดตัวสร้าง QR ได้ กรุณาตรวจสอบอินเทอร์เน็ต", "Could not load QR generator. Please check your connection."));
      return;
    }
    state.activeQrTarget = {
      name: transfer.toMember.name,
      promptPay: rawPromptPay,
      amount: transfer.amount
    };
    dom.ppQrReceiverName.textContent = `${transfer.fromMember.name} → ${transfer.toMember.name}`;
    dom.ppQrReceiverId.textContent = `${tr("พร้อมเพย์", "PromptPay")} ${formatPromptPay(rawPromptPay)}`;
    dom.ppQrAmount.textContent = `฿${formatAmountTwoDecimals(transfer.amount)}`;

    const qr = window.qrcode(0, "M");
    qr.addData(payload);
    qr.make();

    const canvas = dom.ppQrCanvas;
    const ctx = canvas.getContext("2d");
    const size = 260;
    const margin = 12;
    const count = qr.getModuleCount();
    const cell = (size - margin * 2) / count;
    canvas.width = size;
    canvas.height = size;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#0F172A";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(
            Math.floor(margin + c * cell),
            Math.floor(margin + r * cell),
            Math.ceil(cell),
            Math.ceil(cell)
          );
        }
      }
    }
    if (dom.ppQrPreviewImg) {
      dom.ppQrPreviewImg.src = canvas.toDataURL("image/png");
    }
    if (dom.ppQrHint) {
      dom.ppQrHint.textContent = isIosDevice()
        ? tr(
            'กด "บันทึกรูป QR" แล้วเลือก "บันทึกภาพ" เพื่อเก็บลงแอปรูปภาพ (หรือกดค้างที่รูป QR)',
            'Tap "Save QR" → "Save Image" to save to Photos (or press & hold the QR image)'
          )
        : tr(
            "เปิดแอปธนาคารแล้วสแกน QR นี้ ยอดเงินจะถูกกรอกให้อัตโนมัติ",
            "Open your banking app and scan this QR — the amount will be filled automatically"
          );
    }
    dom.dialogPromptPayQr.classList.remove("hidden");
  }

  function isIosDevice() {
    const ua = navigator.userAgent || "";
    return (
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    );
  }

  function canvasToPngFile(canvas, filename) {
    const dataUrl = canvas.toDataURL("image/png");
    const base64 = dataUrl.split(",")[1];
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new File([bytes], filename, { type: "image/png" });
  }

  async function saveOrShareCanvasPng(canvas, filename, shareTitle, desktopSavedMsg, iosLongPressHint) {
    if (isIosDevice()) {
      try {
        const file = canvasToPngFile(canvas, filename);
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: shareTitle
          });
          return;
        }
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
      showMessage(iosLongPressHint);
      return;
    }

    const link = document.createElement("a");
    link.download = filename;
    link.href = canvas.toDataURL("image/png");
    link.click();
    showMessage(desktopSavedMsg);
  }

  function downloadPromptPayQrPng() {
    if (!dom.ppQrCanvas || !state.activeQrTarget) return;
    const { name, promptPay, amount } = state.activeQrTarget;
    const out = document.createElement("canvas");
    out.width = 420;
    out.height = 540;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, out.width, out.height);

    ctx.fillStyle = "#113566";
    ctx.fillRect(0, 0, out.width, 76);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "700 26px 'Noto Sans Thai', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("PromptPay QR", out.width / 2, 38);

    ctx.drawImage(dom.ppQrCanvas, (out.width - 280) / 2, 100, 280, 280);

    ctx.fillStyle = "#0F172A";
    ctx.font = "700 22px 'Noto Sans Thai', sans-serif";
    ctx.fillText(name, out.width / 2, 412);
    ctx.fillStyle = "#64748B";
    ctx.font = "500 18px 'Noto Sans Thai', sans-serif";
    ctx.fillText(formatPromptPay(promptPay), out.width / 2, 444);
    ctx.fillStyle = "#4F46E5";
    ctx.font = "700 30px 'Noto Sans Thai', sans-serif";
    ctx.fillText(`฿${formatAmountTwoDecimals(amount)}`, out.width / 2, 488);

    const safeName = name.replace(/[^\p{L}\p{N}_-]+/gu, "_") || "promptpay";
    const filename = `QR_${safeName}_${amount.toFixed(2)}.png`;
    saveOrShareCanvasPng(
      out,
      filename,
      `PromptPay QR ${name}`,
      tr("บันทึกรูป QR พร้อมเพย์แล้ว!", "Saved PromptPay QR image!"),
      tr(
        'กดค้างที่รูป QR ด้านบนแล้วเลือก "บันทึกลงแอปรูปภาพ" (หรือเปิดใน Safari)',
        'Press & hold the QR image above and choose "Save to Photos" (or open in Safari)'
      )
    );
  }

  // --- CSV Export (UTF-8 BOM for Thai Excel compatibility) ---
  function csvCell(val) {
    const s = String(val ?? "").replace(/"/g, '""');
    return `"${s}"`;
  }

  function exportTripCsv() {
    if (state.members.length === 0 && state.expenses.length === 0) {
      showMessage(tr("ยังไม่มีข้อมูลให้ส่งออก CSV", "No data to export to CSV yet."));
      return;
    }
    const memberMap = new Map(state.members.map((m) => [m.id, m]));
    const rows = [];
    rows.push([tr("ทริป", "Trip"), state.tripName]);
    rows.push([tr("วันที่ส่งออก", "Export Date"), formatThaiDate(Date.now())]);
    rows.push([]);
    rows.push([
      tr("วันที่", "Date"),
      tr("หมวดหมู่", "Category"),
      tr("ชื่อรายการ", "Item"),
      tr("จำนวนเงิน (บาท)", "Amount (THB)"),
      tr("คนจ่าย", "Paid By"),
      tr("ผู้ร่วมหาร", "Split Among"),
      tr("รูปแบบการหาร", "Split Mode"),
      tr("ผู้บันทึกรายการ", "Added By")
    ]);

    const sortedExp = [...state.expenses].sort(
      (a, b) => (a.dateMillis || 0) - (b.dateMillis || 0)
    );
    sortedExp.forEach((e) => {
      const cat = categoryStyleFor(e.title, e.category).label;
      const payer = memberMap.get(e.payerId)?.name || tr("ไม่ทราบ", "Unknown");
      const parts = (e.participantIds || [])
        .map((id) => memberMap.get(id)?.name)
        .filter(Boolean)
        .join(", ");
      const splitLabel =
        e.splitMode === "exact"
          ? tr("ระบุยอดบาท", "Exact Amount")
          : e.splitMode === "shares"
          ? tr("ระบุหุ้น/สัดส่วน", "By Shares")
          : tr("ตามจำนวนคน", "By Headcount");
      rows.push([
        formatThaiDate(e.dateMillis),
        cat,
        displayTitle(e.title),
        Number(e.amount || 0).toFixed(2),
        payer,
        parts,
        splitLabel,
        e.createdByName || ""
      ]);
    });

    rows.push([]);
    rows.push([tr("สรุปยอดรายคน", "Individual Balances")]);
    rows.push([
      tr("ชื่อ", "Name"),
      tr("จำนวนคน", "Headcount"),
      tr("จ่ายจริง (บาท)", "Paid (THB)"),
      tr("ส่วนที่ต้องหาร (บาท)", "Share (THB)"),
      tr("คงเหลือสุทธิ (บาท)", "Net Balance (THB)")
    ]);
    state.balances.forEach((b) => {
      rows.push([
        b.member.name,
        b.member.headcount,
        b.totalPaid.toFixed(2),
        b.actualCost.toFixed(2),
        b.netBalance.toFixed(2)
      ]);
    });

    rows.push([]);
    rows.push([tr("สรุปการโอนเงิน", "Settlement Transfers")]);
    rows.push([
      tr("ผู้โอน", "From"),
      tr("ผู้รับ", "To"),
      tr("จำนวนเงิน (บาท)", "Amount (THB)"),
      tr("พร้อมเพย์", "PromptPay"),
      tr("สถานะ", "Status")
    ]);
    state.settlements.forEach((t) => {
      const sk = settlementKeyFor(t.fromMember.id, t.toMember.id);
      const isPaid = Boolean(state.settlementStatus[sk]?.paid);
      rows.push([
        t.fromMember.name,
        t.toMember.name,
        t.amount.toFixed(2),
        t.toMember.promptPay || "",
        isPaid ? tr("โอนแล้ว", "Paid") : tr("ยังไม่โอน", "Unpaid")
      ]);
    });

    const csvText = "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeName =
      state.tripName.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "") ||
      "TripSummary";
    link.href = url;
    link.download = `${safeName}_${toIsoDateString(Date.now())}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showMessage(tr("ส่งออกไฟล์ CSV เรียบร้อยแล้ว!", "CSV exported!"));
  }

  // --- Friend Book Sheet ---
  function renderFriendBookFormAvatar() {
    const typedName = dom.friendBookNewName.value.trim() || "?";
    applyAvatarStyle(
      dom.friendBookAvatarPreview,
      typedName,
      state.friendBookAvatarDataUrl
    );
  }

  function resetFriendBookForm() {
    state.editingBookFriendId = null;
    state.friendBookAvatarDataUrl = "";
    state.directAvatarTargetBookFriendId = null;
    dom.friendBookAvatarInput.value = "";
    dom.friendBookNewName.value = "";
    dom.friendBookNewPromptPay.value = "";
    dom.btnAddFriendToBook.disabled = true;
    const addLabel = tr("เพิ่มลงสมุดเพื่อน", "Add to Friend Book");
    dom.btnAddFriendToBook.setAttribute("title", addLabel);
    dom.btnAddFriendToBook.setAttribute("aria-label", addLabel);
    if (dom.btnCancelEditBookFriend) {
      dom.btnCancelEditBookFriend.classList.add("hidden");
    }
    if (dom.friendBookNameFieldLabel) {
      dom.friendBookNameFieldLabel.textContent = tr("ชื่อเพื่อน", "Friend's Name");
    }
    if (dom.btnAddFriendToBookIcon) {
      dom.btnAddFriendToBookIcon.textContent = "add";
    }
    renderFriendBookFormAvatar();
  }

  function openFriendBookSheet() {
    dom.friendBookSearch.value = "";
    if (dom.btnClearFriendBookSearch) {
      dom.btnClearFriendBookSearch.classList.add("hidden");
    }
    resetFriendBookForm();
    renderFriendBookList();
    dom.sheetFriendBook.classList.remove("hidden");
  }

  function renderFriendBookList() {
    dom.friendBookTitle.textContent = tr(
      `สมุดเพื่อน (${state.friendBook.length})`,
      `Friend Book (${state.friendBook.length})`
    );

    if (
      state.selectedFriendGroupId &&
      !state.friendGroups.some((g) => g.id === state.selectedFriendGroupId)
    ) {
      state.selectedFriendGroupId = "";
    }
    const activeGroup = state.selectedFriendGroupId
      ? state.friendGroups.find((g) => g.id === state.selectedFriendGroupId) || null
      : null;

    if (dom.friendBookGroupChips) {
      dom.friendBookGroupChips.innerHTML = "";
      const allChip = document.createElement("button");
      allChip.type = "button";
      allChip.className = `group-chip ${!activeGroup ? "active" : ""}`;
      allChip.textContent = tr(`ทั้งหมด (${state.friendBook.length})`, `All (${state.friendBook.length})`);
      allChip.addEventListener("click", () => {
        state.selectedFriendGroupId = "";
        renderFriendBookList();
      });
      dom.friendBookGroupChips.appendChild(allChip);

      state.friendGroups.forEach((g) => {
        const validCount = state.friendBook.filter((f) => (g.memberIds || []).includes(f.id)).length;
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = `group-chip ${activeGroup?.id === g.id ? "active" : ""}`;
        chip.textContent = `${g.name} (${validCount})`;
        chip.addEventListener("click", () => {
          state.selectedFriendGroupId = g.id;
          renderFriendBookList();
        });
        dom.friendBookGroupChips.appendChild(chip);
      });

      const addGroupChip = document.createElement("button");
      addGroupChip.type = "button";
      addGroupChip.className = "group-chip is-add";
      addGroupChip.innerHTML = `<span class="material-symbols-rounded">add</span><span>${tr("กลุ่มใหม่", "New Group")}</span>`;
      addGroupChip.addEventListener("click", createFriendGroup);
      dom.friendBookGroupChips.appendChild(addGroupChip);
    }

    if (dom.friendBookActiveGroupBanner) {
      dom.friendBookActiveGroupBanner.classList.toggle("hidden", !activeGroup);
      if (activeGroup) {
        const validCount = state.friendBook.filter((f) =>
          (activeGroup.memberIds || []).includes(f.id)
        ).length;
        dom.friendBookActiveGroupTitle.textContent = tr(
          `กลุ่ม "${activeGroup.name}" (${validCount} คน)`,
          `Group "${activeGroup.name}" (${validCount})`
        );
        const canInsertIntoTrip = !state.showHomeView && canCurrentUserEditSharedTrip();
        dom.btnPullActiveGroup.classList.toggle("hidden", !canInsertIntoTrip || validCount === 0);
        dom.btnPullActiveGroupText.textContent = tr(
          `ดึงทั้งกลุ่มเข้าทริป (${validCount} คน)`,
          `Add whole group (${validCount})`
        );
        dom.btnRenameFriendGroup.onclick = () => renameFriendGroup(activeGroup.id);
        dom.btnDeleteFriendGroup.onclick = () => deleteFriendGroup(activeGroup.id);
        dom.btnPullActiveGroup.onclick = () => addFriendGroupToTrip(activeGroup);
      }
    }

    if (dom.friendBookAddRow) {
      dom.friendBookAddRow.classList.toggle(
        "hidden",
        Boolean(activeGroup) && !state.editingBookFriendId
      );
    }

    const q = dom.friendBookSearch.value.trim().toLowerCase();
    const filtered = q
      ? state.friendBook.filter(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            (f.promptPay || "").toLowerCase().includes(q)
        )
      : state.friendBook;

    const isEmpty = filtered.length === 0;
    dom.friendBookEmpty.classList.toggle("hidden", !isEmpty);
    dom.friendBookList.classList.toggle("hidden", isEmpty);

    if (isEmpty) {
      dom.friendBookEmptyTitle.textContent =
        state.friendBook.length === 0
          ? tr("สมุดเพื่อนยังว่าง", "Friend Book is empty")
          : tr("ไม่พบเพื่อนที่ค้นหา", "No matching friends");
      dom.friendBookEmptyMsg.textContent =
        state.friendBook.length === 0
          ? tr("เพิ่มรายชื่อด้านบนเพื่อเก็บไว้ใช้ครั้งต่อไป", "Add friends above to reuse them in future trips")
          : tr("ลองค้นหาด้วยคำอื่น", "Try a different search term");
      return;
    }

    const tripMemberNames = new Set(
      state.members.map((m) => m.name.toLowerCase())
    );

    const buildFriendRow = (friend, isInActiveGroup) => {
      const row = document.createElement("div");
      row.className = "book-item-row";

      const avBtn = document.createElement("button");
      avBtn.type = "button";
      avBtn.className = "avatar-picker-btn";
      avBtn.title = tr("แตะเพื่อเปลี่ยนรูปโปรไฟล์", "Tap to change profile photo");

      const av = document.createElement("div");
      av.className = "avatar-circle avatar-md";
      av.style.width = "40px";
      av.style.height = "40px";
      applyAvatarStyle(av, friend.name, friend.avatarUrl);

      const camBadge = document.createElement("span");
      camBadge.className = "avatar-camera-badge badge-sm";
      camBadge.innerHTML = `<span class="material-symbols-rounded">photo_camera</span>`;

      avBtn.appendChild(av);
      avBtn.appendChild(camBadge);
      avBtn.addEventListener("click", () => {
        state.directAvatarTargetBookFriendId = friend.id;
        dom.friendBookAvatarInput.click();
      });

      const main = document.createElement("div");
      main.className = "row-main";

      const title = document.createElement("div");
      title.className = "row-title";
      title.textContent = friend.name;

      const sub = document.createElement("div");
      sub.className = "row-sub";
      sub.textContent =
        friend.promptPay && friend.promptPay.trim()
          ? `💳 ${tr("พร้อมเพย์", "PromptPay")} ${formatPromptPay(friend.promptPay)}`
          : tr("ยังไม่ระบุพร้อมเพย์", "No PromptPay set");

      main.appendChild(title);
      main.appendChild(sub);

      row.appendChild(avBtn);
      row.appendChild(main);

      if (activeGroup) {
        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = `group-toggle-pill ${isInActiveGroup ? "in-group" : ""}`;
        toggleBtn.innerHTML = `<span class="material-symbols-rounded">${isInActiveGroup ? "check" : "add"}</span><span>${isInActiveGroup ? tr("ในกลุ่ม", "In Group") : tr("เข้ากลุ่ม", "Add")}</span>`;
        toggleBtn.addEventListener("click", () =>
          toggleFriendInGroup(activeGroup.id, friend.id)
        );
        row.appendChild(toggleBtn);
      } else {
        const canInsertIntoTrip = !state.showHomeView && canCurrentUserEditSharedTrip();
        if (canInsertIntoTrip) {
          const isAlreadyInTrip = tripMemberNames.has(friend.name.toLowerCase());
          const pickBtn = document.createElement("button");
          pickBtn.type = "button";
          pickBtn.className = "btn-text-sm";
          pickBtn.disabled = isAlreadyInTrip;
          pickBtn.textContent = isAlreadyInTrip ? tr("เพิ่มแล้ว", "Added") : tr("+ ดึงเข้าทริป", "+ Add");
          pickBtn.style.opacity = isAlreadyInTrip ? "0.45" : "1";
          pickBtn.addEventListener("click", () => {
            if (
              addMemberToTrip(
                friend.name,
                friend.promptPay || "",
                1,
                false,
                friend.avatarUrl || ""
              )
            ) {
              renderFriendBookList();
              showMessage(tr(`ดึง "${friend.name}" เข้าทริปแล้ว`, `Added "${friend.name}" to trip.`));
            }
          });
          row.appendChild(pickBtn);
        }

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "icon-btn-sm icon-btn-edit";
        editBtn.title = tr("แก้ไข", "Edit");
        editBtn.innerHTML = `<span class="material-symbols-rounded">edit</span>`;
        editBtn.addEventListener("click", () => {
          state.editingBookFriendId = friend.id;
          state.friendBookAvatarDataUrl = friend.avatarUrl || "";
          dom.friendBookNewName.value = friend.name;
          dom.friendBookNewPromptPay.value = friend.promptPay || "";
          dom.btnAddFriendToBook.disabled = false;
          const saveLabel = tr("บันทึกการแก้ไข", "Save changes");
          dom.btnAddFriendToBook.setAttribute("title", saveLabel);
          dom.btnAddFriendToBook.setAttribute("aria-label", saveLabel);
          if (dom.btnCancelEditBookFriend) {
            dom.btnCancelEditBookFriend.classList.remove("hidden");
          }
          if (dom.friendBookNameFieldLabel) {
            dom.friendBookNameFieldLabel.textContent = tr("แก้ไขชื่อเพื่อน", "Edit Friend's Name");
          }
          if (dom.btnAddFriendToBookIcon) {
            dom.btnAddFriendToBookIcon.textContent = "check";
          }
          renderFriendBookFormAvatar();
          dom.friendBookNewName.focus();
        });

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "icon-btn-sm icon-btn-delete";
        delBtn.title = tr("ลบเพื่อน", "Delete friend");
        delBtn.innerHTML = `<span class="material-symbols-rounded">delete</span>`;
        delBtn.addEventListener("click", () => deleteFriendFromBook(friend.id));

        row.appendChild(editBtn);
        row.appendChild(delBtn);
      }
      return row;
    };

    dom.friendBookList.innerHTML = "";
    if (!activeGroup) {
      filtered.forEach((friend) => dom.friendBookList.appendChild(buildFriendRow(friend, false)));
    } else {
      const idSet = new Set(activeGroup.memberIds || []);
      const inGroup = filtered.filter((f) => idSet.has(f.id));
      const others = filtered.filter((f) => !idSet.has(f.id));

      if (inGroup.length === 0) {
        const hint = document.createElement("div");
        hint.className = "group-section-label";
        hint.textContent = tr(
          'ยังไม่มีสมาชิกในกลุ่มนี้ แตะ "+ เข้ากลุ่ม" ด้านล่างเพื่อเพิ่มได้เลย',
          'No members in this group yet. Tap "+ Add" below to include friends.'
        );
        dom.friendBookList.appendChild(hint);
      } else {
        inGroup.forEach((f) => dom.friendBookList.appendChild(buildFriendRow(f, true)));
      }
      if (others.length > 0) {
        const label = document.createElement("div");
        label.className = "group-section-label";
        label.textContent = tr("เพิ่มเพื่อนเข้ากลุ่มนี้", "Add friends to this group");
        dom.friendBookList.appendChild(label);
        others.forEach((f) => dom.friendBookList.appendChild(buildFriendRow(f, false)));
      }
    }
  }

  // --- Cloud Trips Sheet ---
  function openCloudTripsSheet() {
    if (!state.currentUser) {
      showMessage(tr("กรุณาเข้าสู่ระบบด้วย Google ก่อนดูประวัติ", "Please sign in with Google to view history."));
      return;
    }
    const privateCount = getAllLoadedCloudTrips().length;
    const sharedCount = state.sharedTrips.length;
    if (state.cloudTripsTab === "shared" && sharedCount === 0 && privateCount > 0) {
      state.cloudTripsTab = "private";
    } else if (state.cloudTripsTab === "private" && privateCount === 0 && sharedCount > 0) {
      state.cloudTripsTab = "shared";
    }
    dom.sheetCloudTrips.classList.remove("hidden");
    loadCloudTrips();
  }

  function renderCloudTripsList() {
    dom.cloudTripsLoading.classList.add("hidden");
    const privateTrips = getAllLoadedCloudTrips();
    const sharedTrips = state.sharedTrips;
    const activeTab = state.cloudTripsTab === "private" ? "private" : "shared";

    if (dom.cloudTripsTabShared) {
      const isSharedActive = activeTab === "shared";
      dom.cloudTripsTabShared.classList.toggle("active", isSharedActive);
      dom.cloudTripsTabShared.setAttribute("aria-selected", String(isSharedActive));
    }
    if (dom.cloudTripsTabPrivate) {
      const isPrivateActive = activeTab === "private";
      dom.cloudTripsTabPrivate.classList.toggle("active", isPrivateActive);
      dom.cloudTripsTabPrivate.setAttribute("aria-selected", String(isPrivateActive));
    }
    if (dom.cloudTripsTabSharedLabel) {
      dom.cloudTripsTabSharedLabel.textContent = tr(
        `ทริปที่แชร์ (${sharedTrips.length})`,
        `Shared (${sharedTrips.length})`
      );
    }
    if (dom.cloudTripsTabPrivateLabel) {
      dom.cloudTripsTabPrivateLabel.textContent = tr(
        `ทริปส่วนตัว (${privateTrips.length})`,
        `Personal (${privateTrips.length})`
      );
    }

    const visibleTrips = activeTab === "shared" ? sharedTrips : privateTrips;
    const isEmpty = visibleTrips.length === 0;
    dom.cloudTripsEmpty.classList.toggle("hidden", !isEmpty);
    dom.cloudTripsList.classList.toggle("hidden", isEmpty);
    if (dom.btnLoadMoreCloudTrips) {
      dom.btnLoadMoreCloudTrips.classList.toggle(
        "hidden",
        activeTab !== "private" || !state.hasMoreCloudTrips || isEmpty
      );
    }

    if (isEmpty) {
      if (activeTab === "shared") {
        if (dom.cloudTripsEmptyIcon) dom.cloudTripsEmptyIcon.textContent = "🤝";
        if (dom.cloudTripsEmptyTitle) {
          dom.cloudTripsEmptyTitle.textContent = tr("ยังไม่มีทริปที่แชร์", "No shared trips yet");
        }
        if (dom.cloudTripsEmptyMsg) {
          dom.cloudTripsEmptyMsg.textContent = tr(
            "กดปุ่มแชร์ในหน้าทริป หรือเข้าร่วมผ่านลิงก์เชิญของเพื่อน",
            "Tap Share on a trip or join using a friend's invite link"
          );
        }
      } else {
        if (dom.cloudTripsEmptyIcon) dom.cloudTripsEmptyIcon.textContent = "☁️";
        if (dom.cloudTripsEmptyTitle) {
          dom.cloudTripsEmptyTitle.textContent = tr(
            "ยังไม่มีทริปส่วนตัวบน Cloud",
            "No personal cloud trips yet"
          );
        }
        if (dom.cloudTripsEmptyMsg) {
          dom.cloudTripsEmptyMsg.textContent = tr(
            'กด "บันทึก Cloud" เพื่อเก็บข้อมูลทริปไว้ออนไลน์',
            'Tap "Save Cloud" to back up your trip online'
          );
        }
      }
      return;
    }

    dom.cloudTripsList.innerHTML = "";
    visibleTrips.forEach((trip) => {
      const isShared = Boolean(trip.isShared);
      const isOwner = isShared && trip.ownerUid === state.currentUser?.uid;
      const total =
        typeof trip.totalAmount === "number"
          ? trip.totalAmount
          : trip.expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
      const expCount = isShared ? trip.expensesCount || 0 : trip.expenses.length;

      const row = document.createElement("div");
      row.className = "cloud-trip-row";

      const tile = document.createElement("div");
      tile.className = "emoji-tile";
      tile.style.width = "42px";
      tile.style.height = "42px";
      tile.style.backgroundColor = isShared
        ? "rgba(20, 184, 166, 0.16)"
        : "rgba(79, 70, 229, 0.15)";
      tile.textContent = isShared ? "🤝" : "🏕️";

      const main = document.createElement("div");
      main.className = "row-main";

      const title = document.createElement("div");
      title.className = "row-title";
      title.textContent = trip.tripName;

      const sub = document.createElement("div");
      sub.className = "row-sub";
      const datePart = formatTripCardDate(trip) ? `${formatTripCardDate(trip)} · ` : "";
      const headcount = totalHeadcountOf(trip.members);
      sub.textContent = tr(
        `${datePart}${headcount} คน · ${expCount} รายการ · ฿${formatAmount(total)}`,
        `${datePart}${pluralEn(headcount, "person", "people")} · ${pluralEn(expCount, "item")} · ฿${formatAmount(total)}`
      );

      main.appendChild(title);
      main.appendChild(sub);

      if (isShared) {
        const tags = document.createElement("div");
        tags.className = "cloud-trip-badges";

        const roleTag = document.createElement("span");
        roleTag.className = `cloud-tag ${isOwner ? "tag-owner" : ""}`;
        const collabCount = Math.max(
          Object.keys(trip.collaborators || {}).length,
          (trip.allowedUids || []).length,
          1
        );
        roleTag.textContent = isOwner
          ? tr(`แชร์ · เจ้าของ (${collabCount})`, `Shared · Owner (${collabCount})`)
          : tr(`แชร์ · ร่วมกรอก (${collabCount})`, `Shared · Editor (${collabCount})`);
        tags.appendChild(roleTag);

        if (!trip.shareEnabled) {
          const lockTag = document.createElement("span");
          lockTag.className = "cloud-tag tag-locked";
          lockTag.textContent = tr("ปิดรับแก้ไข", "Editing Closed");
          tags.appendChild(lockTag);
        }
        main.appendChild(tags);
      }

      row.appendChild(tile);
      row.appendChild(main);

      if (!isShared || isOwner) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "icon-btn-sm icon-btn-delete";
        delBtn.title = tr("ลบทริป", "Delete trip");
        delBtn.innerHTML = `<span class="material-symbols-rounded">delete</span>`;
        delBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (isShared) {
            deleteSharedTrip(trip.id);
          } else {
            deleteCloudTrip(trip.id);
          }
        });
        row.appendChild(delBtn);
      }

      row.addEventListener("click", () => {
        dom.sheetCloudTrips.classList.add("hidden");
        openTripFromCloud(trip);
      });

      dom.cloudTripsList.appendChild(row);
    });
  }

  // --- Receipt Preview Dialog ---
  function openReceiptPreviewDialog(src) {
    dom.receiptFullImg.src = src;
    dom.dialogReceiptPreview.classList.remove("hidden");
  }

  // --- Summary Image Preview Sheet ---
  async function openSummaryImagePreviewSheet() {
    if (state.members.length === 0 && state.expenses.length === 0) {
      showMessage(tr("กรุณาเพิ่มสมาชิกหรือค่าใช้จ่ายก่อนสร้างรูปภาพ", "Please add members or expenses before generating an image."));
      return;
    }

    dom.sheetImagePreview.classList.remove("hidden");
    dom.imagePreviewLoading.classList.remove("hidden");
    dom.summaryPreviewImg.classList.add("hidden");
    dom.btnDownloadSummaryImg.disabled = true;
    dom.btnShareSummaryImgNow.disabled = true;

    try {
      const totalHeadcount = state.members.reduce(
        (sum, m) => sum + Math.max(1, Number(m.headcount) || 1),
        0
      );
      const totalAmount = state.expenses.reduce(
        (sum, e) => sum + Number(e.amount || 0),
        0
      );

      const canvas = await renderSummaryCanvas({
        tripName: state.tripName,
        members: state.members,
        expenses: state.expenses,
        balances: state.balances,
        settlements: state.settlements,
        totalAmount,
        totalHeadcount,
        helpers: exporterHelpers,
        options: {
          showAllExpenses: Boolean(dom.optImgShowAllExpenses?.checked),
          showRecorder: dom.optImgShowRecorder ? Boolean(dom.optImgShowRecorder.checked) : true,
          showCategoryStats: dom.optImgShowCategoryStats
            ? Boolean(dom.optImgShowCategoryStats.checked)
            : true
        }
      });

      state.latestSummaryCanvas = canvas;
      dom.summaryPreviewImg.src = canvas.toDataURL("image/png");
      dom.imagePreviewLoading.classList.add("hidden");
      dom.summaryPreviewImg.classList.remove("hidden");
      dom.btnDownloadSummaryImg.disabled = false;
      dom.btnShareSummaryImgNow.disabled = false;
    } catch (err) {
      dom.imagePreviewLoading.classList.add("hidden");
      showMessage(tr(`สร้างรูปไม่สำเร็จ: ${err.message}`, `Failed to generate image: ${err.message}`));
    }
  }

  function downloadSummaryImage() {
    if (!state.latestSummaryCanvas) return;
    const safeName =
      state.tripName.replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "") ||
      "TripSummary";
    const filename = `${safeName}_${Date.now()}.png`;
    saveOrShareCanvasPng(
      state.latestSummaryCanvas,
      filename,
      state.tripName || "Trip Summary",
      tr("บันทึกรูปภาพเรียบร้อยแล้ว", "Summary image saved!"),
      tr(
        'กดค้างที่รูปพรีวิวด้านบนแล้วเลือก "บันทึกลงแอปรูปภาพ" (หรือกดปุ่มแชร์รูปภาพ)',
        'Press & hold the preview image above and choose "Save to Photos" (or tap Share Image)'
      )
    );
  }

  async function shareSummaryImage() {
    if (!state.latestSummaryCanvas) return;
    try {
      const blob = await new Promise((res) =>
        state.latestSummaryCanvas.toBlob(res, "image/png")
      );
      if (!blob) throw new Error(tr("ไม่สามารถสร้างไฟล์รูปภาพได้", "Could not create image file"));

      const file = new File([blob], "trip_summary.png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: state.tripName,
          text: tr(`สรุปค่าใช้จ่าย: ${state.tripName}`, `Trip Summary: ${state.tripName}`),
          files: [file]
        });
        return;
      }

      if (navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob })
        ]);
        showMessage(
          tr(
            "คัดลอกรูปภาพลงคลิปบอร์ดแล้ว (กดวางใน LINE ได้เลย)",
            "Image copied to clipboard (paste directly into LINE or chat)"
          )
        );
        return;
      }

      downloadSummaryImage();
    } catch (err) {
      if (err.name !== "AbortError") {
        downloadSummaryImage();
      }
    }
  }

  // ============================================================================
  // 12. Event Listeners Setup
  // ============================================================================

  function applyLanguage() {
    if (window.TripI18n) {
      window.TripI18n.applyDomTranslations(document);
    }
    initCategoryPresets();
    renderCategoryPresetSelection();
    renderProfileHeader();
    renderAll();
    if (!dom.sheetShareTrip.classList.contains("hidden")) renderShareTripSheet();
    if (!dom.sheetFriendBook.classList.contains("hidden")) renderFriendBookList();
    if (!dom.sheetCloudTrips.classList.contains("hidden")) renderCloudTripsList();
  }

  function handleToggleLanguage() {
    if (!window.TripI18n) return;
    const prevDefaultName = defaultTripName();
    window.TripI18n.toggleLang();
    if (
      !state.tripId &&
      !state.sharedTripId &&
      state.members.length === 0 &&
      state.expenses.length === 0 &&
      state.tripName === prevDefaultName
    ) {
      state.tripName = defaultTripName();
      if (dom.tripNameInput) dom.tripNameInput.value = state.tripName;
    }
    applyLanguage();
  }

  function setupEvents() {
    // Language Toggle (TH / EN)
    if (dom.btnToggleLang) {
      dom.btnToggleLang.addEventListener("click", handleToggleLanguage);
    }
    if (dom.btnHomeToggleLang) {
      dom.btnHomeToggleLang.addEventListener("click", handleToggleLanguage);
    }

    // Theme Toggle
    dom.btnToggleTheme.addEventListener("click", () => {
      state.isDarkMode = !state.isDarkMode;
      saveDarkModePref(state.isDarkMode);
      applyTheme();
    });

    // Google Sign-In / Sign-Out
    const triggerGoogleSignIn = async () => {
      if (!auth || !window.firebase) {
        showMessage(tr("ระบบ Cloud กำลังเตรียมความพร้อม กรุณาลองอีกครั้ง", "Cloud service is initializing. Please try again."));
        return;
      }
      const provider = new window.firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      try {
        await auth.signInWithPopup(provider);
        showMessage(tr("เข้าสู่ระบบสำเร็จ!", "Signed in!"));
      } catch (err) {
        if (err.code === "auth/popup-blocked") {
          await auth.signInWithRedirect(provider);
        } else if (
          err.code === "auth/operation-not-supported-in-this-environment" ||
          window.location.protocol === "file:"
        ) {
          showMessage(
            tr(
              "เข้าสู่ระบบด้วย Google ต้องเปิดผ่านลิงก์เว็บ (เช่น GitHub Pages) ไม่สามารถเปิดผ่าน file:// ได้โดยตรง",
              "Google Sign-In requires a web URL (such as GitHub Pages) and cannot run from file://."
            )
          );
        } else if (err.code !== "auth/popup-closed-by-user") {
          showMessage(tr(`เข้าสู่ระบบไม่สำเร็จ: ${err.message}`, `Sign-in failed: ${err.message}`));
        }
      }
    };

    dom.btnSignIn.addEventListener("click", triggerGoogleSignIn);
    if (dom.btnShareSheetSignIn) {
      dom.btnShareSheetSignIn.addEventListener("click", triggerGoogleSignIn);
    }

    // Shared Trip Entry Points & Controls
    if (dom.btnHeroShareTrip) {
      dom.btnHeroShareTrip.addEventListener("click", openShareTripSheet);
    }
    if (dom.btnOpenShareTripSheet) {
      dom.btnOpenShareTripSheet.addEventListener("click", openShareTripSheet);
    }
    if (dom.btnBannerManageShare) {
      dom.btnBannerManageShare.addEventListener("click", openShareTripSheet);
    }
    if (dom.btnCreateSharedTrip) {
      dom.btnCreateSharedTrip.addEventListener("click", createSharedTripFromCurrent);
    }
    if (dom.toggleShareEnabled) {
      dom.toggleShareEnabled.addEventListener("change", () => {
        toggleSharedTripEnabled(dom.toggleShareEnabled.checked);
      });
    }
    if (dom.btnCopyShareLink) {
      dom.btnCopyShareLink.addEventListener("click", () => {
        const link = dom.shareInviteLinkInput.value;
        if (!link) return;
        copyTextToClipboard(
          link,
          tr("คัดลอกลิงก์เชิญแล้ว ส่งให้เพื่อนได้เลย!", "Invite link copied! Send it to your friends.")
        );
      });
    }
    if (dom.btnNativeShareLink) {
      dom.btnNativeShareLink.addEventListener("click", async () => {
        const link = dom.shareInviteLinkInput.value;
        if (!link) return;
        const shareText = tr(
          `ชวนช่วยกรอกค่าใช้จ่ายทริป "${state.tripName}" 🏕️`,
          `Join & help split expenses for "${state.tripName}" 🏕️`
        );
        if (navigator.share) {
          try {
            await navigator.share({
              title: state.tripName,
              text: shareText,
              url: link
            });
            return;
          } catch (err) {
            if (err.name === "AbortError") return;
          }
        }
        copyTextToClipboard(
          `${shareText}\n${link}`,
          tr("คัดลอกลิงก์เชิญแล้ว ส่งเข้าแชทได้เลย!", "Invite link copied! Paste it into chat.")
        );
      });
    }
    if (dom.btnRegenerateShareLink) {
      dom.btnRegenerateShareLink.addEventListener("click", regenerateSharedTripToken);
    }
    if (dom.btnLeaveSharedTrip) {
      dom.btnLeaveSharedTrip.addEventListener("click", leaveCurrentSharedTrip);
    }
    if (dom.btnSaveSharedAsLocalCopy) {
      dom.btnSaveSharedAsLocalCopy.addEventListener("click", copySharedTripAsLocalTrip);
    }
    if (dom.btnPublishReadOnlyView) {
      dom.btnPublishReadOnlyView.addEventListener("click", publishPublicReadOnlyView);
    }
    if (dom.btnCopyReadOnlyLink) {
      dom.btnCopyReadOnlyLink.addEventListener("click", () => {
        const link = dom.readOnlyLinkInput?.value || "";
        if (!link) return;
        copyTextToClipboard(
          link,
          tr(
            "คัดลอกลิงก์ดูอย่างเดียวแล้ว! ส่งให้เพื่อนเปิดดูได้เลย",
            "Read-only link copied! Send it to anyone to view."
          )
        );
      });
    }
    if (dom.btnNativeShareReadOnlyLink) {
      dom.btnNativeShareReadOnlyLink.addEventListener("click", async () => {
        const link = dom.readOnlyLinkInput?.value || "";
        if (!link) return;
        const shareText = tr(
          `สรุปค่าใช้จ่ายทริป "${state.tripName}" (ดูอย่างเดียว ไม่ต้องล็อกอิน) 🧾`,
          `Expense summary for "${state.tripName}" (view only, no login needed) 🧾`
        );
        if (navigator.share) {
          try {
            await navigator.share({ title: state.tripName, text: shareText, url: link });
            return;
          } catch (err) {
            if (err.name === "AbortError") return;
          }
        }
        copyTextToClipboard(
          `${shareText}\n${link}`,
          tr("คัดลอกลิงก์ดูอย่างเดียวแล้ว ส่งเข้าแชทได้เลย!", "Read-only link copied!")
        );
      });
    }
    if (dom.btnDisableReadOnlyView) {
      dom.btnDisableReadOnlyView.addEventListener("click", disablePublicReadOnlyView);
    }
    if (dom.btnExitReadOnlyView) {
      dom.btnExitReadOnlyView.addEventListener("click", exitReadOnlyView);
    }
    if (dom.cloudTripsTabShared) {
      dom.cloudTripsTabShared.addEventListener("click", () => {
        if (state.cloudTripsTab === "shared") return;
        state.cloudTripsTab = "shared";
        renderCloudTripsList();
      });
    }
    if (dom.cloudTripsTabPrivate) {
      dom.cloudTripsTabPrivate.addEventListener("click", () => {
        if (state.cloudTripsTab === "private") return;
        state.cloudTripsTab = "private";
        renderCloudTripsList();
      });
    }

    // Join Shared Trip Dialog
    if (dom.btnCancelJoinTrip) {
      dom.btnCancelJoinTrip.addEventListener("click", () => {
        dom.dialogJoinSharedTrip.classList.add("hidden");
        clearJoinParamsFromUrl();
        state.pendingJoin = null;
      });
    }
    if (dom.btnConfirmJoinTrip) {
      dom.btnConfirmJoinTrip.addEventListener("click", () => {
        if (state.currentUser) {
          processPendingJoinSharedTrip();
        } else {
          triggerGoogleSignIn();
        }
      });
    }

    // Home View Navigation & Controls
    if (dom.btnBackToHome) {
      dom.btnBackToHome.addEventListener("click", () => {
        if (state.isReadOnlyView) {
          exitReadOnlyView();
          return;
        }
        if (hasTripContent(state)) {
          if ((state.tripName || "").trim()) {
            commitTripName();
          }
          if (cloudAutoSyncTimer && !isSharedTripActive() && state.tripId && (state.tripName || "").trim()) {
            cancelCloudAutoSync();
            saveTripToCloud({ silent: true });
          }
        } else {
          // Restore previous saved local draft if the user backed out of an empty "New Trip"
          const diskDraft = loadActiveDraft();
          if (hasTripContent(diskDraft)) {
            state.tripId = diskDraft.tripId || "";
            state.sharedTripId = diskDraft.sharedTripId || "";
            state.tripName = diskDraft.tripName || defaultTripName();
            state.members = Array.isArray(diskDraft.members) ? diskDraft.members : [];
            state.expenses = Array.isArray(diskDraft.expenses) ? diskDraft.expenses : [];
            state.settlementStatus =
              diskDraft.settlementStatus && typeof diskDraft.settlementStatus === "object"
                ? diskDraft.settlementStatus
                : {};
            state.draftUpdatedAtMs = Number(diskDraft.updatedAtMs) || 0;
            dom.tripNameInput.value = state.tripName;
            recalculateState({ skipAutoSync: true, skipDraftSave: true });
          }
        }
        setView(true);
      });
    }
    if (dom.btnHomeToggleTheme) {
      dom.btnHomeToggleTheme.addEventListener("click", () => {
        state.isDarkMode = !state.isDarkMode;
        saveDarkModePref(state.isDarkMode);
        applyTheme();
      });
    }
    if (dom.btnHomeSignIn) {
      dom.btnHomeSignIn.addEventListener("click", triggerGoogleSignIn);
    }
    if (dom.btnHomeNoticeSignIn) {
      dom.btnHomeNoticeSignIn.addEventListener("click", triggerGoogleSignIn);
    }
    if (dom.btnHomeProfileAvatar) {
      dom.btnHomeProfileAvatar.addEventListener("click", (ev) => {
        ev.stopPropagation();
        dom.homeProfileDropdown.classList.toggle("hidden");
      });
    }
    if (dom.btnHomeSignOut) {
      dom.btnHomeSignOut.addEventListener("click", async () => {
        dom.btnSignOut.click();
      });
    }
    if (dom.btnHomeNewTrip) {
      dom.btnHomeNewTrip.addEventListener("click", startNewTripFromHome);
    }
    if (dom.btnHomeEmptyNewTrip) {
      dom.btnHomeEmptyNewTrip.addEventListener("click", startNewTripFromHome);
    }
    if (dom.btnHomeEmptySecondary) {
      dom.btnHomeEmptySecondary.addEventListener("click", () => {
        if (state.currentUser) {
          openCloudTripsSheet();
        } else {
          triggerGoogleSignIn();
        }
      });
    }
    if (dom.btnHomeHistory) {
      dom.btnHomeHistory.addEventListener("click", openCloudTripsSheet);
    }
    if (dom.btnHomeSeeAllHistory) {
      dom.btnHomeSeeAllHistory.addEventListener("click", openCloudTripsSheet);
    }
    if (dom.btnHomeFriendBook) {
      dom.btnHomeFriendBook.addEventListener("click", openFriendBookSheet);
    }
    if (dom.btnHomeJoinLink) {
      dom.btnHomeJoinLink.addEventListener("click", () => {
        dom.inputJoinInviteLink.value = "";
        dom.btnSubmitJoinByLink.disabled = true;
        dom.dialogJoinByLink.classList.remove("hidden");
        setTimeout(() => dom.inputJoinInviteLink.focus(), 60);
      });
    }
    if (dom.inputJoinInviteLink) {
      dom.inputJoinInviteLink.addEventListener("input", () => {
        dom.btnSubmitJoinByLink.disabled = !dom.inputJoinInviteLink.value.trim();
      });
    }
    if (dom.btnCancelJoinByLink) {
      dom.btnCancelJoinByLink.addEventListener("click", () => {
        dom.dialogJoinByLink.classList.add("hidden");
      });
    }
    if (dom.btnSubmitJoinByLink) {
      dom.btnSubmitJoinByLink.addEventListener("click", () => {
        const parsed = parseInviteLinkInput(dom.inputJoinInviteLink.value);
        if (!parsed) {
          showMessage(
            tr(
              "รูปแบบลิงก์เชิญไม่ถูกต้อง (ต้องมี ?sharedTrip=...&invite=...)",
              "Invalid invite link format (must include ?sharedTrip=...&invite=...)"
            )
          );
          return;
        }
        dom.dialogJoinByLink.classList.add("hidden");
        state.pendingJoin = parsed;
        if (state.currentUser) {
          processPendingJoinSharedTrip();
        } else {
          showJoinSharedTripDialog("signin");
        }
      });
    }

    dom.btnProfileAvatar.addEventListener("click", (ev) => {
      ev.stopPropagation();
      dom.profileDropdown.classList.toggle("hidden");
    });

    document.addEventListener("click", () => {
      dom.profileDropdown.classList.add("hidden");
      if (dom.homeProfileDropdown) dom.homeProfileDropdown.classList.add("hidden");
    });

    if (dom.btnLoadMoreCloudTrips) {
      dom.btnLoadMoreCloudTrips.addEventListener("click", loadMoreCloudTrips);
    }

    dom.btnSignOut.addEventListener("click", async () => {
      if (!auth) return;
      try {
        await auth.signOut();
        clearAuthHint();
        cancelCloudAutoSync();
        detachSharedTripListeners();
        state.currentUser = null;
        state.cloudTrips = [];
        state.olderCloudTrips = [];
        state.lastCloudTripDoc = null;
        state.hasMoreCloudTrips = false;
        state.cloudHistoryLoaded = false;
        state.sharedTripsLoaded = false;
        state.sharedTrips = [];
        state.sharedTripMeta = null;
        renderProfileHeader();
        renderSharedTripBanner();
        updateQuickActionCounts();
        showMessage(tr("ออกจากระบบเรียบร้อยแล้ว", "Signed out."));
      } catch (err) {
        showMessage(tr(`ออกจากระบบไม่สำเร็จ: ${err.message}`, `Sign-out failed: ${err.message}`));
      }
    });

    // Trip Name, Clear (x), & Today Button — auto-sync ONLY after editing finishes
    function commitTripName() {
      if (isSharedTripActive() && !canCurrentUserEditSharedTrip()) return;
      const trimmed = (dom.tripNameInput.value || "").trim();
      renderTripNameValidation();
      if (!trimmed) {
        return;
      }
      if (trimmed !== state.tripName) {
        state.tripName = trimmed;
      }
      dom.tripNameInput.value = trimmed;
      saveActiveDraft();
      if (sharedTripNameSyncTimer) {
        clearTimeout(sharedTripNameSyncTimer);
        sharedTripNameSyncTimer = null;
      }
      if (isSharedTripActive()) {
        const currentRemote = state.sharedTrips.find((t) => t.id === state.sharedTripId);
        if (currentRemote && currentRemote.tripName === trimmed) return;
        syncSharedTripMetaFields({ tripName: trimmed }).catch((err) => {
          console.warn("Sync trip name error:", err);
          showMessage(tr(`ซิงค์ชื่อทริปไม่สำเร็จ: ${err.message}`, `Failed to sync trip name: ${err.message}`));
        });
      } else if (state.tripId && state.currentUser) {
        const currentRemote = state.cloudTrips.find((t) => t.id === state.tripId);
        if (currentRemote && currentRemote.tripName === trimmed) return;
        saveTripToCloud({ silent: true });
      }
    }

    dom.tripNameInput.addEventListener("input", () => {
      if (sharedTripNameSyncTimer) {
        clearTimeout(sharedTripNameSyncTimer);
        sharedTripNameSyncTimer = null;
      }
      cancelCloudAutoSync();
      state.tripName = dom.tripNameInput.value;
      renderTripNameValidation();
      if (state.tripName.trim()) {
        saveActiveDraft();
      }
    });

    dom.tripNameInput.addEventListener("blur", () => {
      commitTripName();
    });

    dom.tripNameInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        dom.tripNameInput.blur();
      }
    });

    if (dom.btnClearTripName) {
      dom.btnClearTripName.addEventListener("click", () => {
        if (sharedTripNameSyncTimer) {
          clearTimeout(sharedTripNameSyncTimer);
          sharedTripNameSyncTimer = null;
        }
        cancelCloudAutoSync();
        state.tripName = "";
        dom.tripNameInput.value = "";
        renderTripNameValidation();
        dom.tripNameInput.focus();
      });
    }

    dom.btnSetToday.addEventListener("click", () => {
      state.tripName = defaultTripName();
      dom.tripNameInput.value = state.tripName;
      renderTripNameValidation();
      commitTripName();
    });

    // Quick Actions
    dom.qaFriendBook.addEventListener("click", openFriendBookSheet);
    dom.qaHistory.addEventListener("click", openCloudTripsSheet);
    dom.qaSaveCloud.addEventListener("click", saveTripToCloud);
    dom.qaNewTrip.addEventListener("click", () => {
      dom.dialogNewTripConfirm.classList.remove("hidden");
    });

    // Confirm New Trip
    dom.btnCancelNewTrip.addEventListener("click", () => {
      dom.dialogNewTripConfirm.classList.add("hidden");
    });
    dom.btnConfirmNewTrip.addEventListener("click", () => {
      cancelCloudAutoSync();
      detachSharedTripListeners();
      state.tripId = "";
      state.sharedTripId = "";
      state.sharedTripMeta = null;
      state.tripName = defaultTripName();
      state.members = [];
      state.expenses = [];
      state.settlementStatus = {};
      state.expenseSearch = "";
      state.expenseFilter = "all";
      if (dom.expenseSearchInput) dom.expenseSearchInput.value = "";
      if (dom.btnClearExpenseSearch) dom.btnClearExpenseSearch.classList.add("hidden");
      dom.tripNameInput.value = state.tripName;
      dom.dialogNewTripConfirm.classList.add("hidden");
      recalculateState({ skipAutoSync: true, forceDraftSave: true });
      showMessage(tr("ล้างข้อมูลปัจจุบันเรียบร้อยแล้ว", "Started a fresh trip."));
    });

    // Pull Friends From Book Sheet
    function openPullFriendsSheet() {
      state.selectedPullFriendIds = new Set();
      if (dom.pullSheetSearch) dom.pullSheetSearch.value = "";
      renderPullFriendsSheet();
      dom.sheetPullFriends.classList.remove("hidden");
    }

    function renderPullFriendsSheet() {
      if (!dom.sheetPullFriends) return;
      const existingNames = new Set(state.members.map((m) => m.name.toLowerCase()));
      const available = state.friendBook.filter(
        (f) => !existingNames.has(f.name.toLowerCase())
      );
      const availIds = new Set(available.map((f) => f.id));

      dom.btnPullSheetAddAllText.textContent = tr(
        `ดึงทั้งหมด (${available.length} คน)`,
        `Import All (${available.length})`
      );
      dom.btnPullSheetAddAll.disabled = available.length === 0;

      const availableGroups = state.friendGroups.filter((g) =>
        (g.memberIds || []).some((id) => availIds.has(id))
      );
      dom.pullSheetGroupsSection.classList.toggle("hidden", availableGroups.length === 0);
      dom.pullSheetGroupsList.innerHTML = "";
      availableGroups.forEach((group) => {
        const count = (group.memberIds || []).filter((id) => availIds.has(id)).length;
        const gBtn = document.createElement("button");
        gBtn.type = "button";
        gBtn.className = "group-chip is-pull";
        const gIcon = document.createElement("span");
        gIcon.className = "material-symbols-rounded";
        gIcon.textContent = "group_add";
        const gLabel = document.createElement("span");
        gLabel.textContent = `${group.name} (${count})`;
        gBtn.appendChild(gIcon);
        gBtn.appendChild(gLabel);
        gBtn.addEventListener("click", () => {
          addFriendGroupToTrip(group);
          dom.sheetPullFriends.classList.add("hidden");
        });
        dom.pullSheetGroupsList.appendChild(gBtn);
      });

      dom.pullSheetSearchWrap.classList.toggle("hidden", available.length <= 4);
      const q = (dom.pullSheetSearch.value || "").trim().toLowerCase();
      const filtered = q
        ? available.filter(
            (f) =>
              f.name.toLowerCase().includes(q) ||
              (f.promptPay || "").toLowerCase().includes(q)
          )
        : available;

      dom.pullSheetFriendsList.innerHTML = "";
      if (filtered.length === 0) {
        const msg = document.createElement("div");
        msg.className = "expense-filter-empty";
        msg.textContent =
          available.length === 0
            ? tr("เพื่อนในสมุดอยู่ในทริปครบแล้ว", "All friends from your book are already in this trip.")
            : tr("ไม่พบเพื่อนที่ค้นหา", "No matching friends found.");
        dom.pullSheetFriendsList.appendChild(msg);
      } else {
        filtered.forEach((friend) => {
          const isSelected = state.selectedPullFriendIds.has(friend.id);
          const row = document.createElement("button");
          row.type = "button";
          row.className = `pull-friend-row ${isSelected ? "selected" : ""}`;

          const av = document.createElement("div");
          av.className = "avatar-circle avatar-md";
          av.style.width = "38px";
          av.style.height = "38px";
          applyAvatarStyle(av, friend.name, friend.avatarUrl);

          const main = document.createElement("div");
          main.className = "row-main";
          const title = document.createElement("div");
          title.className = "row-title";
          title.textContent = friend.name;
          const sub = document.createElement("div");
          sub.className = "row-sub";
          sub.textContent =
            friend.promptPay && friend.promptPay.trim()
              ? `${tr("พร้อมเพย์", "PromptPay")} ${formatPromptPay(friend.promptPay)}`
              : tr("ยังไม่ระบุพร้อมเพย์", "No PromptPay set");
          main.appendChild(title);
          main.appendChild(sub);

          const check = document.createElement("span");
          check.className = "pull-check-circle";
          if (isSelected) {
            check.innerHTML = `<span class="material-symbols-rounded">check</span>`;
          }

          row.appendChild(av);
          row.appendChild(main);
          row.appendChild(check);
          row.addEventListener("click", () => {
            if (state.selectedPullFriendIds.has(friend.id)) {
              state.selectedPullFriendIds.delete(friend.id);
            } else {
              state.selectedPullFriendIds.add(friend.id);
            }
            renderPullFriendsSheet();
          });
          dom.pullSheetFriendsList.appendChild(row);
        });
      }

      const selCount = Array.from(state.selectedPullFriendIds).filter((id) =>
        availIds.has(id)
      ).length;
      dom.btnPullSheetClearSelected.classList.toggle("hidden", selCount === 0);
      dom.btnPullSheetConfirmSelected.disabled = selCount === 0;
      dom.btnPullSheetConfirmSelected.textContent =
        selCount === 0
          ? tr("เลือกเพื่อนด้านบนเพื่อเพิ่ม", "Select friends above to add")
          : tr(`เพิ่มที่เลือก (${selCount} คน)`, `Add Selected (${selCount})`);
    }

    // Members Card Empty Actions
    dom.btnEmptyAddMember.addEventListener("click", openAddMemberSheet);
    dom.btnEmptyAddAllBook.addEventListener("click", openPullFriendsSheet);
    if (dom.btnPullSheetAddAll) {
      dom.btnPullSheetAddAll.addEventListener("click", () => {
        addAllSavedFriendsToTrip();
        dom.sheetPullFriends.classList.add("hidden");
      });
    }
    if (dom.btnPullSheetClearSelected) {
      dom.btnPullSheetClearSelected.addEventListener("click", () => {
        state.selectedPullFriendIds = new Set();
        renderPullFriendsSheet();
      });
    }
    if (dom.pullSheetSearch) {
      dom.pullSheetSearch.addEventListener("input", renderPullFriendsSheet);
    }
    if (dom.btnPullSheetConfirmSelected) {
      dom.btnPullSheetConfirmSelected.addEventListener("click", () => {
        const currentNames = new Set(state.members.map((m) => m.name.toLowerCase()));
        const toAdd = state.friendBook
          .filter(
            (f) =>
              state.selectedPullFriendIds.has(f.id) &&
              !currentNames.has(f.name.toLowerCase())
          )
          .map((f) => ({
            id: generateId("m_"),
            name: f.name,
            promptPay: f.promptPay || "",
            headcount: 1,
            avatarUrl: f.avatarUrl || ""
          }));
        if (toAdd.length === 0) {
          showMessage(tr("เพื่อนที่เลือกอยู่ในทริปครบแล้ว", "Selected friends are already in this trip."));
          return;
        }
        state.members = [...state.members, ...toAdd];
        recalculateState();
        if (isSharedTripActive()) {
          syncSharedTripMetaFields({ friendsData: serializeMembers(state.members) }).catch(
            (err) => showMessage(tr(`ซิงค์รายชื่อสมาชิกไม่สำเร็จ: ${err.message}`, `Failed to sync members: ${err.message}`))
          );
        }
        dom.sheetPullFriends.classList.add("hidden");
        showMessage(tr(`เพิ่มเพื่อนเข้าทริป ${toAdd.length} คนแล้ว`, `Added ${toAdd.length} friends to trip.`));
      });
    }

    // Add Member Sheet Avatar Upload Controls
    const triggerAddMemberPhoto = () => dom.addMemberAvatarInput.click();
    dom.btnPickAddMemberAvatar.addEventListener("click", triggerAddMemberPhoto);
    dom.btnAddMemberUploadPhoto.addEventListener("click", triggerAddMemberPhoto);
    dom.addMemberAvatarInput.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        showMessage(tr("กรุณาเลือกไฟล์รูปภาพเท่านั้น", "Please select an image file only."));
        return;
      }
      try {
        state.addMemberAvatarDataUrl = await compressAvatarFileToDataUrl(file);
        renderAddMemberAvatarPicker();
      } catch (_) {
        showMessage(tr("ไม่สามารถอ่านไฟล์รูปภาพนี้ได้", "Unable to read this image file."));
      }
    });
    dom.btnClearAddMemberAvatar.addEventListener("click", () => {
      state.addMemberAvatarDataUrl = "";
      dom.addMemberAvatarInput.value = "";
      renderAddMemberAvatarPicker();
    });

    // Add Member Sheet Controls
    dom.addMemberName.addEventListener("input", () => {
      const val = dom.addMemberName.value.trim();
      dom.btnConfirmAddMember.disabled = !val;
      renderAddMemberAvatarPicker();
    });
    dom.addMemberName.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && dom.addMemberName.value.trim()) {
        dom.btnConfirmAddMember.click();
      }
    });
    dom.addMemberDec.addEventListener("click", () => {
      state.addMemberHeadcount = Math.max(1, state.addMemberHeadcount - 1);
      dom.addMemberHeadcountVal.textContent = String(state.addMemberHeadcount);
      dom.addMemberDec.disabled = state.addMemberHeadcount <= 1;
    });
    dom.addMemberInc.addEventListener("click", () => {
      state.addMemberHeadcount += 1;
      dom.addMemberHeadcountVal.textContent = String(state.addMemberHeadcount);
      dom.addMemberDec.disabled = false;
    });
    dom.btnConfirmAddMember.addEventListener("click", () => {
      const added = addMemberToTrip(
        dom.addMemberName.value,
        dom.addMemberPromptPay.value,
        state.addMemberHeadcount,
        true,
        state.addMemberAvatarDataUrl
      );
      if (added) {
        dom.addMemberName.value = "";
        dom.addMemberPromptPay.value = "";
        state.addMemberHeadcount = 1;
        state.addMemberAvatarDataUrl = "";
        dom.addMemberAvatarInput.value = "";
        dom.addMemberHeadcountVal.textContent = "1";
        dom.addMemberDec.disabled = true;
        dom.btnConfirmAddMember.disabled = true;
        renderAddMemberAvatarPicker();
        renderAddMemberBookSection();
      }
    });
    dom.btnSheetAddAllBook.addEventListener("click", addAllSavedFriendsToTrip);

    // Edit Member Sheet Avatar Upload Controls
    const triggerEditMemberPhoto = () => dom.editMemberAvatarInput.click();
    dom.btnPickEditMemberAvatar.addEventListener("click", triggerEditMemberPhoto);
    dom.btnEditMemberUploadPhoto.addEventListener("click", triggerEditMemberPhoto);
    dom.editMemberAvatarInput.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        showMessage(tr("กรุณาเลือกไฟล์รูปภาพเท่านั้น", "Please select an image file only."));
        return;
      }
      try {
        state.editMemberAvatarDataUrl = await compressAvatarFileToDataUrl(file);
        renderEditMemberAvatarPicker();
      } catch (_) {
        showMessage(tr("ไม่สามารถอ่านไฟล์รูปภาพนี้ได้", "Unable to read this image file."));
      }
    });
    dom.btnClearEditMemberAvatar.addEventListener("click", () => {
      state.editMemberAvatarDataUrl = "";
      dom.editMemberAvatarInput.value = "";
      renderEditMemberAvatarPicker();
    });

    // Edit Member Sheet Controls
    dom.editMemberName.addEventListener("input", () => {
      const val = dom.editMemberName.value.trim();
      dom.btnSaveMember.disabled = !val;
      renderEditMemberAvatarPicker();
    });
    dom.editMemberDec.addEventListener("click", () => {
      state.editMemberHeadcount = Math.max(1, state.editMemberHeadcount - 1);
      dom.editMemberHeadcountVal.textContent = String(state.editMemberHeadcount);
      dom.editMemberDec.disabled = state.editMemberHeadcount <= 1;
    });
    dom.editMemberInc.addEventListener("click", () => {
      state.editMemberHeadcount += 1;
      dom.editMemberHeadcountVal.textContent = String(state.editMemberHeadcount);
      dom.editMemberDec.disabled = false;
    });
    dom.btnSaveMember.addEventListener("click", () => {
      if (!state.editingMemberId) return;
      updateMemberInTrip(
        state.editingMemberId,
        dom.editMemberName.value,
        dom.editMemberPromptPay.value,
        state.editMemberHeadcount,
        state.editMemberAvatarDataUrl
      );
      dom.sheetEditMember.classList.add("hidden");
    });
    dom.btnRemoveMember.addEventListener("click", () => {
      if (!state.editingMemberId) return;
      removeMemberFromTrip(state.editingMemberId);
      dom.sheetEditMember.classList.add("hidden");
    });

    // Expense Triggers
    dom.btnSectionAddExpense.addEventListener("click", () =>
      openExpenseEditorSheet(null)
    );
    dom.btnFirstExpense.addEventListener("click", () =>
      openExpenseEditorSheet(null)
    );
    dom.fabAddExpense.addEventListener("click", () =>
      openExpenseEditorSheet(null)
    );

    // Expense Editor Sheet Controls
    dom.expenseTitleInput.addEventListener("input", () => {
      renderCategoryPresetSelection();
      validateExpenseSheetForm();
    });
    dom.expenseTitleInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        dom.expenseAmountInput?.focus();
      }
    });
    dom.expenseAmountInput.addEventListener("input", () => {
      updateCustomSplitSummaryOnly();
      validateExpenseSheetForm();
    });
    dom.expenseAmountInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        dom.expenseAmountInput.blur();
      }
    });
    if (dom.btnAmountDone) {
      dom.btnAmountDone.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
      });
      dom.btnAmountDone.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        dom.expenseAmountInput?.blur();
      });
    }
    dom.addMemberName?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        dom.addMemberPromptPay?.focus();
      }
    });
    dom.addMemberPromptPay?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        dom.addMemberPromptPay.blur();
      }
    });
    dom.editMemberName?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        dom.editMemberPromptPay?.focus();
      }
    });
    dom.editMemberPromptPay?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        dom.editMemberPromptPay.blur();
      }
    });
    dom.expenseDateInput.addEventListener("click", () => {
      if (typeof dom.expenseDateInput.showPicker === "function") {
        try {
          dom.expenseDateInput.showPicker();
        } catch (_) {
          // Ignore if browser blocks or picker is already open
        }
      }
    });
    dom.expenseDateInput.addEventListener("change", () => {
      state.expenseFormDateMillis = parseIsoDateToMillis(dom.expenseDateInput.value);
      dom.expenseDateDisplay.textContent = formatThaiDate(state.expenseFormDateMillis);
    });
    dom.btnSelectAllParticipants.addEventListener("click", () => {
      if (getExpenseFormReadOnlyFlag()) return;
      state.expenseFormParticipants = new Set(state.members.map((m) => m.id));
      renderExpenseEditorParticipantChips();
      renderCustomSplitSection();
      validateExpenseSheetForm();
    });
    dom.btnClearParticipants.addEventListener("click", () => {
      if (getExpenseFormReadOnlyFlag()) return;
      state.expenseFormParticipants = new Set();
      renderExpenseEditorParticipantChips();
      renderCustomSplitSection();
      validateExpenseSheetForm();
    });

    // Split Mode Tabs
    if (dom.expenseSplitModeTabs) {
      dom.expenseSplitModeTabs.querySelectorAll(".split-mode-tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (getExpenseFormReadOnlyFlag()) return;
          const nextMode = btn.dataset.splitMode || "headcount";
          state.expenseFormSplitMode = nextMode;
          renderCustomSplitSection();
          validateExpenseSheetForm();
        });
      });
    }
    if (dom.btnClearCustomSplit) {
      dom.btnClearCustomSplit.addEventListener("click", clearCustomSplitValues);
    }
    if (dom.btnSplitEvenly) {
      dom.btnSplitEvenly.addEventListener("click", distributeEvenlyInCustomSplit);
    }

    // Expense Toolbar (Search / Sort)
    if (dom.expenseSearchInput) {
      dom.expenseSearchInput.addEventListener("input", () => {
        state.expenseSearch = dom.expenseSearchInput.value;
        dom.btnClearExpenseSearch?.classList.toggle("hidden", !state.expenseSearch);
        renderExpensesSection();
      });
    }
    if (dom.btnClearExpenseSearch) {
      dom.btnClearExpenseSearch.addEventListener("click", () => {
        state.expenseSearch = "";
        dom.expenseSearchInput.value = "";
        dom.btnClearExpenseSearch.classList.add("hidden");
        renderExpensesSection();
      });
    }
    if (dom.expenseSortSelect) {
      dom.expenseSortSelect.addEventListener("change", () => {
        state.expenseSort = dom.expenseSortSelect.value || "date_desc";
        renderExpensesSection();
      });
    }

    // Delete Expense Confirm Dialog
    if (dom.btnCancelDeleteExp) {
      dom.btnCancelDeleteExp.addEventListener("click", () => {
        state.pendingDeleteExpenseId = null;
        dom.dialogDeleteExpenseConfirm.classList.add("hidden");
      });
    }
    if (dom.btnConfirmDeleteExp) {
      dom.btnConfirmDeleteExp.addEventListener("click", () => {
        const targetId = state.pendingDeleteExpenseId;
        state.pendingDeleteExpenseId = null;
        dom.dialogDeleteExpenseConfirm.classList.add("hidden");
        dom.sheetExpenseEditor.classList.add("hidden");
        if (targetId) removeExpense(targetId);
      });
    }

    // Reusable In-App Confirm Dialog
    if (dom.btnCancelAppConfirm) {
      dom.btnCancelAppConfirm.addEventListener("click", () => resolveAppConfirm(false));
    }
    if (dom.btnOkAppConfirm) {
      dom.btnOkAppConfirm.addEventListener("click", () => resolveAppConfirm(true));
    }

    // Reusable In-App Prompt Dialog
    if (dom.appPromptInput && dom.btnOkAppPrompt) {
      dom.appPromptInput.addEventListener("input", () => {
        dom.btnOkAppPrompt.disabled = !dom.appPromptInput.value.trim();
      });
      dom.appPromptInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" && dom.appPromptInput.value.trim()) {
          ev.preventDefault();
          resolveAppPrompt(dom.appPromptInput.value);
        }
      });
    }
    if (dom.btnCancelAppPrompt) {
      dom.btnCancelAppPrompt.addEventListener("click", () => resolveAppPrompt(null));
    }
    if (dom.btnOkAppPrompt) {
      dom.btnOkAppPrompt.addEventListener("click", () => {
        const val = dom.appPromptInput ? dom.appPromptInput.value : "";
        if (!val.trim()) return;
        resolveAppPrompt(val);
      });
    }

    // PromptPay QR Dialog Controls
    if (dom.btnClosePpQr) {
      dom.btnClosePpQr.addEventListener("click", () => {
        dom.dialogPromptPayQr.classList.add("hidden");
      });
    }
    if (dom.btnCopyFromQr) {
      dom.btnCopyFromQr.addEventListener("click", () => {
        const pp = state.activeQrTarget?.promptPay;
        if (pp) copyTextToClipboard(pp, tr(`คัดลอกพร้อมเพย์ ${pp} แล้ว`, `Copied PromptPay ${pp}`));
      });
    }
    if (dom.btnDownloadQrPng) {
      dom.btnDownloadQrPng.addEventListener("click", downloadPromptPayQrPng);
    }

    // Settlement Transfer Slip Upload
    if (dom.settlementSlipInput) {
      dom.settlementSlipInput.addEventListener("change", async (ev) => {
        const file = ev.target.files?.[0];
        const sKey = state.activeSlipSettlementKey;
        state.activeSlipSettlementKey = null;
        dom.settlementSlipInput.value = "";
        if (!file || !sKey) return;
        if (!file.type.startsWith("image/")) {
          showMessage(tr("กรุณาเลือกไฟล์รูปภาพเท่านั้น", "Please select an image file only."));
          return;
        }
        try {
          let slipUrl = await compressImageFileToDataUrl(file);
          if (state.currentUser && storage) {
            const fileName = `slip_${sKey}_${Date.now()}.jpg`;
            const storagePath = isSharedTripActive()
              ? `receipts/sharedTrips/${state.sharedTripId}/${fileName}`
              : `receipts/${state.currentUser.uid}/${fileName}`;
            const uploadedUrl = await tryUploadImageToStorage(storagePath, slipUrl);
            if (uploadedUrl) {
              slipUrl = uploadedUrl;
            }
          }
          const prev = state.settlementStatus[sKey] || {};
          const matchingTransfer = state.settlements.find(
            (t) => settlementKeyFor(t.fromMember.id, t.toMember.id) === sKey
          );
          const paidAmountVal = matchingTransfer
            ? Number(Number(matchingTransfer.amount || 0).toFixed(2))
            : prev.paidAmount;
          const me = getCurrentUserMeta();
          let updatedStatus = {
            ...state.settlementStatus,
            [sKey]: {
              ...prev,
              paid: true,
              paidAtMs: Date.now(),
              ...(typeof paidAmountVal === "number" ? { paidAmount: paidAmountVal } : {}),
              slipUrl,
              updatedByName: me.name || ""
            }
          };
          let slipSkippedForSize = false;
          if (state.currentUser && slipUrl && slipUrl.startsWith("data:")) {
            const approxBytes = isSharedTripActive()
              ? estimateSharedTripMetaBytes(state.members, updatedStatus)
              : estimatePersonalTripBytes(state.members, state.expenses, updatedStatus);
            if (approxBytes > FIRESTORE_SAFE_DOC_BYTES) {
              slipSkippedForSize = true;
              updatedStatus = {
                ...state.settlementStatus,
                [sKey]: {
                  ...prev,
                  paid: true,
                  paidAtMs: Date.now(),
                  ...(typeof paidAmountVal === "number" ? { paidAmount: paidAmountVal } : {}),
                  slipUrl: prev.slipUrl || null,
                  updatedByName: me.name || ""
                }
              };
            }
          }
          state.settlementStatus = updatedStatus;
          saveActiveDraft();
          renderSettlementsSection();
          if (isSharedTripActive()) {
            syncSharedTripMetaFields({ settlementStatus: updatedStatus }).catch((err) => {
              showMessage(tr(`ซิงค์สลิปการโอนไม่สำเร็จ: ${err.message}`, `Failed to sync transfer slip: ${err.message}`));
            });
          } else {
            scheduleCloudAutoSync();
          }
          if (slipSkippedForSize) {
            showMessage(
              tr(
                "ทำเครื่องหมายโอนแล้วให้แล้ว แต่ไม่ได้บันทึกรูปสลิปเพิ่มเพราะทริปนี้ใกล้เต็ม 1 MB (ขีดจำกัด Firestore ฟรี)",
                "Marked as paid, but skipped slip image because this trip is near Firestore's 1 MB free-tier limit."
              )
            );
          } else {
            showMessage(tr("✅ แนบสลิปและทำเครื่องหมายโอนแล้วเรียบร้อย!", "✅ Slip attached and marked as paid!"));
          }
        } catch (_) {
          showMessage(tr("ไม่สามารถอ่านไฟล์รูปภาพนี้ได้", "Unable to read this image file."));
        }
      });
    }

    // Summary Image Option Checkboxes (live re-render)
    [dom.optImgShowAllExpenses, dom.optImgShowRecorder, dom.optImgShowCategoryStats].forEach(
      (chk) => {
        if (!chk) return;
        chk.addEventListener("change", () => {
          if (!dom.sheetImagePreview.classList.contains("hidden")) {
            openSummaryImagePreviewSheet();
          }
        });
      }
    );

    // Export CSV
    if (dom.btnExportCsv) {
      dom.btnExportCsv.addEventListener("click", () => {
        if (dom.sheetExportSummary) dom.sheetExportSummary.classList.add("hidden");
        exportTripCsv();
      });
    }

    // Snackbar Undo Button
    if (dom.snackbarUndoBtn) {
      dom.snackbarUndoBtn.addEventListener("click", () => {
        if (typeof snackbarActionHandler === "function") {
          const fn = snackbarActionHandler;
          snackbarActionHandler = null;
          if (snackbarTimer) clearTimeout(snackbarTimer);
          dom.snackbar.classList.remove("visible", "has-action");
          dom.snackbarUndoBtn.classList.add("hidden");
          fn();
        }
      });
    }
    dom.btnAttachReceipt.addEventListener("click", () => {
      dom.expenseReceiptInput.click();
    });
    dom.expenseReceiptInput.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        showMessage(tr("กรุณาเลือกไฟล์รูปภาพเท่านั้น", "Please select an image file only."));
        return;
      }
      try {
        state.expenseFormReceiptFile = file;
        state.expenseFormReceiptDataUrl = await compressImageFileToDataUrl(file);
        renderExpenseEditorReceiptThumb();
      } catch (_) {
        showMessage(tr("ไม่สามารถอ่านไฟล์รูปภาพนี้ได้", "Unable to read this image file."));
      }
    });
    dom.btnRemoveReceipt.addEventListener("click", () => {
      state.expenseFormReceiptFile = null;
      state.expenseFormReceiptDataUrl = null;
      dom.expenseReceiptInput.value = "";
      renderExpenseEditorReceiptThumb();
    });
    dom.btnSubmitNewExpense.addEventListener("click", saveExpenseFromSheet);
    dom.btnUpdateEditingExpense.addEventListener("click", saveExpenseFromSheet);
    dom.btnDeleteEditingExpense.addEventListener("click", () => {
      if (state.editingExpenseId) {
        requestDeleteExpense(state.editingExpenseId);
      }
    });

    // Export & Share Actions
    if (dom.btnOpenExportSheet && dom.sheetExportSummary) {
      dom.btnOpenExportSheet.addEventListener("click", () => {
        dom.sheetExportSummary.classList.remove("hidden");
      });
    }

    dom.btnCopyLineSummary.addEventListener("click", () => {
      if (dom.sheetExportSummary) dom.sheetExportSummary.classList.add("hidden");
      const text = generateLineSummary(
        state.tripName,
        state.members,
        state.expenses,
        state.balances,
        state.settlements
      );
      copyTextToClipboard(
        text,
        tr("คัดลอกสรุปข้อความแล้ว นำไปส่งลง LINE ได้เลย!", "Summary copied! Ready to paste into LINE.")
      );
    });

    dom.btnShareTextSummary.addEventListener("click", async () => {
      if (dom.sheetExportSummary) dom.sheetExportSummary.classList.add("hidden");
      const text = generateLineSummary(
        state.tripName,
        state.members,
        state.expenses,
        state.balances,
        state.settlements
      );
      if (navigator.share) {
        try {
          await navigator.share({
            title: state.tripName,
            text
          });
          return;
        } catch (err) {
          if (err.name === "AbortError") return;
        }
      }
      copyTextToClipboard(text, tr("คัดลอกสรุปข้อความแล้ว", "Summary text copied!"));
    });

    dom.btnShareImageSummary.addEventListener("click", () => {
      if (dom.sheetExportSummary) dom.sheetExportSummary.classList.add("hidden");
      openSummaryImagePreviewSheet();
    });

    // Image Preview Sheet Actions
    dom.btnDownloadSummaryImg.addEventListener("click", downloadSummaryImage);
    dom.btnShareSummaryImgNow.addEventListener("click", shareSummaryImage);

    // Friend Book Sheet Avatar & Controls (Add & Edit)
    dom.btnPickFriendBookAvatar.addEventListener("click", () => {
      state.directAvatarTargetBookFriendId = null;
      dom.friendBookAvatarInput.click();
    });

    dom.friendBookAvatarInput.addEventListener("change", async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        showMessage(tr("กรุณาเลือกไฟล์รูปภาพเท่านั้น", "Please select an image file only."));
        return;
      }
      try {
        const avatarDataUrl = await compressAvatarFileToDataUrl(file);
        if (state.directAvatarTargetBookFriendId) {
          const targetId = state.directAvatarTargetBookFriendId;
          state.directAvatarTargetBookFriendId = null;
          let targetName = "";
          state.friendBook = state.friendBook.map((f) => {
            if (f.id === targetId) {
              targetName = f.name;
              return { ...f, avatarUrl: avatarDataUrl };
            }
            return f;
          });
          saveLocalFriendBook(state.friendBook);
          saveSavedFriendsToCloud(state.friendBook);

          // Also update matching member in current trip immediately
          if (targetName) {
            let tripChanged = false;
            if (!state.showHomeView && canCurrentUserEditSharedTrip()) {
              let tripChanged = false;
              state.members = state.members.map((m) => {
                if (m.name.toLowerCase() === targetName.toLowerCase()) {
                  tripChanged = true;
                  return { ...m, avatarUrl: avatarDataUrl };
                }
                return m;
              });
              if (tripChanged) recalculateState();
            }
          }

          renderFriendBookList();
          renderAddMemberBookSection();
          showMessage(tr(`อัปเดตรูปโปรไฟล์ของ "${targetName}" เรียบร้อย!`, `Updated profile photo for "${targetName}"!`));
        } else {
          state.friendBookAvatarDataUrl = avatarDataUrl;
          renderFriendBookFormAvatar();
        }
      } catch (_) {
        showMessage(tr("ไม่สามารถอ่านไฟล์รูปภาพนี้ได้", "Unable to read this image file."));
      } finally {
        dom.friendBookAvatarInput.value = "";
      }
    });

    dom.friendBookSearch.addEventListener("input", () => {
      if (dom.btnClearFriendBookSearch) {
        dom.btnClearFriendBookSearch.classList.toggle("hidden", !dom.friendBookSearch.value);
      }
      renderFriendBookList();
    });
    if (dom.btnClearFriendBookSearch) {
      dom.btnClearFriendBookSearch.addEventListener("click", () => {
        dom.friendBookSearch.value = "";
        dom.btnClearFriendBookSearch.classList.add("hidden");
        renderFriendBookList();
        dom.friendBookSearch.focus();
      });
    }
    if (dom.btnCancelEditBookFriend) {
      dom.btnCancelEditBookFriend.addEventListener("click", resetFriendBookForm);
    }
    dom.friendBookNewName.addEventListener("input", () => {
      dom.btnAddFriendToBook.disabled = !dom.friendBookNewName.value.trim();
      renderFriendBookFormAvatar();
    });
    dom.friendBookNewName.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && dom.friendBookNewName.value.trim()) {
        dom.btnAddFriendToBook.click();
      }
    });
    dom.btnAddFriendToBook.addEventListener("click", () => {
      const name = dom.friendBookNewName.value.trim();
      const pp = dom.friendBookNewPromptPay.value.trim();
      if (!name) return;

      if (state.editingBookFriendId) {
        const oldBookFriend = state.friendBook.find(
          (f) => f.id === state.editingBookFriendId
        );
        const updated = state.friendBook.map((f) =>
          f.id === state.editingBookFriendId
            ? { ...f, name, promptPay: pp, avatarUrl: state.friendBookAvatarDataUrl }
            : f
        );
        state.friendBook = updated;
        saveLocalFriendBook(updated);
        updateQuickActionCounts();
        saveSavedFriendsToCloud(updated);

        // Sync changes to current trip member ONLY when inside an editable trip view
        if (!state.showHomeView && canCurrentUserEditSharedTrip()) {
          const matchKey = (oldBookFriend?.name || name).toLowerCase();
          let matchedInTrip = false;
          state.members = state.members.map((m) => {
            if (m.name.toLowerCase() === matchKey) {
              matchedInTrip = true;
              return {
                ...m,
                name,
                promptPay: pp || m.promptPay,
                avatarUrl: state.friendBookAvatarDataUrl
              };
            }
            return m;
          });
          if (matchedInTrip) {
            recalculateState();
          }
        }
        showMessage(tr(`อัปเดตข้อมูล "${name}" ในสมุดแล้ว`, `Updated "${name}" in Friend Book.`));
      } else {
        upsertFriendInBook(
          name,
          pp,
          null,
          state.friendBookAvatarDataUrl || undefined
        );
        showMessage(tr(`เพิ่ม "${name}" ลงสมุดประจำแล้ว`, `Added "${name}" to Friend Book.`));
      }

      resetFriendBookForm();
      renderFriendBookList();
      renderMembersSection();
      renderAddMemberBookSection();
    });

    // Receipt Fullscreen Dialog
    dom.btnCloseReceiptPreview.addEventListener("click", () => {
      dom.dialogReceiptPreview.classList.add("hidden");
    });

    // Backdrop click & Escape key to close sheets/dialogs
    document.querySelectorAll(".sheet-backdrop, .modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) {
          if (backdrop === dom.dialogAppConfirm) {
            resolveAppConfirm(false);
            return;
          }
          if (backdrop === dom.dialogAppPrompt) {
            resolveAppPrompt(null);
            return;
          }
          backdrop.classList.add("hidden");
        }
      });
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        closeAllSheets();
      }
    });

    setupSheetGesturesAndHistory();
    setupMobileKeyboardHandling();
  }

  function setupMobileKeyboardHandling() {
    // 1. Track virtual keyboard inset via visualViewport so bottom sheets lift above the keyboard
    const syncKeyboardInset = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const kbHeight = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty(
        "--kb-inset",
        kbHeight > 80 ? `${kbHeight}px` : "0px"
      );
    };
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", syncKeyboardInset);
      window.visualViewport.addEventListener("scroll", syncKeyboardInset);
    }

    // 2. Auto-scroll focused input inside bottom sheets into clear view above the keyboard
    document.addEventListener("focusin", (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches("input, textarea, select")) return;
      if (!target.closest(".bottom-sheet")) return;
      setTimeout(() => {
        try {
          target.scrollIntoView({ block: "center", behavior: "smooth" });
        } catch (_) {}
      }, 150);
    });

    // 3. Tapping non-interactive space inside a bottom sheet dismisses the mobile keyboard (helpful on iOS decimalPad)
    document.querySelectorAll(".sheet-body").forEach((sheetBody) => {
      sheetBody.addEventListener("click", (ev) => {
        const active = document.activeElement;
        if (!(active instanceof HTMLElement) || !active.matches("input, textarea")) return;
        const t = ev.target;
        if (t instanceof HTMLElement && t.closest("input, textarea, select, button, label, a")) {
          return;
        }
        active.blur();
      });
    });
  }

  function setupSheetGesturesAndHistory() {
    const overlays = Array.from(document.querySelectorAll(".sheet-backdrop, .modal-backdrop"));
    const overlayOpenOrder = [];
    let overlayHistoryDepth = 0;
    let isHandlingPopstate = false;
    let ignoreNextPopstateCount = 0;
    const dismissTimers = new WeakMap();
    const snapTimers = new WeakMap();

    function blurFocusedInside(container) {
      const active = document.activeElement;
      if (active && container.contains(active) && typeof active.blur === "function") {
        active.blur();
      }
    }

    function clearSheetTimers(sheet) {
      const dTimer = dismissTimers.get(sheet);
      if (dTimer) {
        clearTimeout(dTimer);
        dismissTimers.delete(sheet);
      }
      const sTimer = snapTimers.get(sheet);
      if (sTimer) {
        clearTimeout(sTimer);
        snapTimers.delete(sheet);
      }
    }

    function resetSheetDragStyles(backdrop) {
      ["is-dismissing", "is-snapping-back", "no-open-anim"].forEach((cls) => {
        if (backdrop.classList.contains(cls)) {
          backdrop.classList.remove(cls);
        }
      });
      if (backdrop.style.backgroundColor) {
        backdrop.style.backgroundColor = "";
      }
      const sheet = backdrop.querySelector(".bottom-sheet");
      if (!sheet) return;
      clearSheetTimers(sheet);
      ["is-dragging", "is-snapping-back", "is-dismissing", "no-open-anim"].forEach((cls) => {
        if (sheet.classList.contains(cls)) {
          sheet.classList.remove(cls);
        }
      });
      if (sheet.style.transform) {
        sheet.style.transform = "";
      }
    }

    function syncHistoryAfterOverlayBatch() {
      if (isHandlingPopstate) return;
      const desiredDepth = overlayOpenOrder.length;
      if (desiredDepth > overlayHistoryDepth) {
        try {
          const baseState = (window.history.state && typeof window.history.state === "object")
            ? { ...window.history.state }
            : {};
          for (let d = overlayHistoryDepth + 1; d <= desiredDepth; d += 1) {
            window.history.pushState({ ...baseState, __tripOverlayDepth: d }, "");
          }
          overlayHistoryDepth = desiredDepth;
        } catch (_) {
          overlayHistoryDepth = desiredDepth;
        }
      } else if (desiredDepth < overlayHistoryDepth) {
        const diff = overlayHistoryDepth - desiredDepth;
        overlayHistoryDepth = desiredDepth;
        try {
          ignoreNextPopstateCount += 1;
          window.history.go(-diff);
        } catch (_) {
          ignoreNextPopstateCount = Math.max(0, ignoreNextPopstateCount - 1);
        }
      }
    }

    // Track initial visible state (if any overlay opened before setup)
    overlays.forEach((el) => {
      if (!el.classList.contains("hidden")) {
        overlayOpenOrder.push(el);
      }
    });
    if (overlayOpenOrder.length > 0) {
      syncHistoryAfterOverlayBatch();
    }

    const observer = new MutationObserver((mutations) => {
      let changed = false;
      const seen = new Set();
      mutations.forEach((m) => {
        const el = m.target;
        if (seen.has(el)) return;
        seen.add(el);
        const isHidden = el.classList.contains("hidden");
        const existingIdx = overlayOpenOrder.indexOf(el);
        // Only react on actual open/close visibility transitions
        if (!isHidden && existingIdx === -1) {
          resetSheetDragStyles(el);
          overlayOpenOrder.push(el);
          changed = true;
        } else if (isHidden && existingIdx !== -1) {
          blurFocusedInside(el);
          resetSheetDragStyles(el);
          overlayOpenOrder.splice(existingIdx, 1);
          changed = true;
        }
      });
      // Discard any class-cleanup mutations triggered inside this callback
      observer.takeRecords();
      if (changed) {
        syncHistoryAfterOverlayBatch();
      }
    });

    overlays.forEach((el) => {
      observer.observe(el, { attributes: true, attributeFilter: ["class"] });
    });

    window.addEventListener("popstate", (ev) => {
      if (ignoreNextPopstateCount > 0) {
        ignoreNextPopstateCount -= 1;
        return;
      }
      const rawDepth = ev.state && typeof ev.state.__tripOverlayDepth === "number"
        ? ev.state.__tripOverlayDepth
        : 0;
      const targetDepth = Math.max(0, rawDepth);
      overlayHistoryDepth = targetDepth;
      if (overlayOpenOrder.length <= targetDepth) return;

      isHandlingPopstate = true;
      try {
        while (overlayOpenOrder.length > targetDepth) {
          const top = overlayOpenOrder.pop();
          if (!top) break;
          if (top === dom.dialogDeleteExpenseConfirm) {
            state.pendingDeleteExpenseId = null;
          }
          if (top === dom.dialogAppConfirm) {
            resolveAppConfirm(false);
          }
          if (top === dom.dialogAppPrompt) {
            resolveAppPrompt(null);
          }
          blurFocusedInside(top);
          resetSheetDragStyles(top);
          top.classList.add("hidden");
        }
        // Drain synchronous class mutations so observer doesn't re-sync history
        observer.takeRecords();
      } finally {
        isHandlingPopstate = false;
      }
    });

    // Swipe-to-dismiss for all .bottom-sheet overlays
    function hasScrolledAncestor(target, sheet) {
      let node = target;
      while (node && node !== sheet) {
        if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1) {
          if (node.scrollTop > 0) return true;
        }
        node = node.parentElement;
      }
      return false;
    }

    function isSwipeBlockedTarget(target) {
      if (!(target instanceof Element)) return false;
      return Boolean(
        target.closest(
          "input, textarea, select, [contenteditable='true'], .category-chips-scroll, .avatar-picker-row"
        )
      );
    }

    function attachSheetSwipe(backdrop) {
      const sheet = backdrop.querySelector(".bottom-sheet");
      if (!sheet) return;
      const handle = sheet.querySelector(".sheet-handle");

      let tracking = false;
      let dragging = false;
      let startedOnDragZone = false;
      let startX = 0;
      let startY = 0;
      let lastY = 0;
      let lastTime = 0;
      let prevY = 0;
      let prevTime = 0;
      let currentDy = 0;

      function applyDragVisual(dy) {
        const clamped = Math.max(0, dy);
        currentDy = clamped;
        const height = Math.max(240, sheet.offsetHeight || 480);
        const progress = Math.min(1, clamped / height);
        sheet.style.transform = `translate3d(0, ${clamped}px, 0)`;
        backdrop.style.backgroundColor = `rgba(15, 23, 42, ${(0.52 * (1 - progress * 0.7)).toFixed(3)})`;
      }

      function finishDrag(cancelled) {
        if (!tracking) return;
        const wasDragging = dragging;
        const dy = currentDy;
        const dt = Math.max(1, lastTime - prevTime);
        const sinceLastMove = performance.now() - lastTime;
        const vy = sinceLastMove > 120 ? 0 : (lastY - prevY) / dt; // px/ms

        tracking = false;
        dragging = false;
        currentDy = 0;

        if (!wasDragging) return;

        const sheetHeight = Math.max(240, sheet.offsetHeight || 480);
        const dismissThreshold = Math.min(110, sheetHeight * 0.25);
        const shouldDismiss = !cancelled && (dy > dismissThreshold || (dy > 48 && vy > 0.5));

        clearSheetTimers(sheet);
        // Keep open animations suppressed for the rest of this open session
        // so removing snap-back/dismiss classes never replays slideUp/fadeIn.
        sheet.classList.add("no-open-anim");
        backdrop.classList.add("no-open-anim");

        if (shouldDismiss) {
          blurFocusedInside(sheet);
          sheet.classList.remove("is-dragging", "is-snapping-back");
          backdrop.classList.remove("is-snapping-back");
          sheet.classList.add("is-dismissing");
          void sheet.offsetHeight;
          sheet.style.transform = "";
          backdrop.classList.add("is-dismissing");
          const timer = setTimeout(() => {
            dismissTimers.delete(sheet);
            backdrop.classList.add("hidden");
            resetSheetDragStyles(backdrop);
          }, 220);
          dismissTimers.set(sheet, timer);
        } else {
          sheet.classList.remove("is-dragging", "is-dismissing");
          backdrop.classList.remove("is-dismissing");
          sheet.classList.add("is-snapping-back");
          backdrop.classList.add("is-snapping-back");
          void sheet.offsetHeight;
          sheet.style.transform = "";
          backdrop.style.backgroundColor = "";
          const timer = setTimeout(() => {
            snapTimers.delete(sheet);
            sheet.classList.remove("is-snapping-back");
            backdrop.classList.remove("is-snapping-back");
          }, 260);
          snapTimers.set(sheet, timer);
        }
      }

      // Touch gestures (mobile browsers)
      sheet.addEventListener(
        "touchstart",
        (ev) => {
          if (ev.touches.length !== 1 || backdrop.classList.contains("hidden")) return;
          if (backdrop.classList.contains("is-dismissing")) return;
          const target = ev.target;
          startedOnDragZone = target instanceof Element && Boolean(target.closest(".sheet-handle, .sheet-header"));
          if (!startedOnDragZone) {
            if (isSwipeBlockedTarget(target) || hasScrolledAncestor(target, sheet)) {
              tracking = false;
              return;
            }
          }
          const t = ev.touches[0];
          tracking = true;
          dragging = false;
          startX = t.clientX;
          startY = t.clientY;
          lastY = t.clientY;
          prevY = t.clientY;
          lastTime = performance.now();
          prevTime = lastTime;
          currentDy = 0;
        },
        { passive: true }
      );

      sheet.addEventListener(
        "touchmove",
        (ev) => {
          if (!tracking || ev.touches.length !== 1) return;
          const t = ev.touches[0];
          const dx = t.clientX - startX;
          const dy = t.clientY - startY;

          if (!dragging) {
            if (dy < -6) {
              // User is scrolling down into content -> let native scroll handle it
              tracking = false;
              return;
            }
            if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
            if (!startedOnDragZone && Math.abs(dx) > Math.abs(dy) * 0.85) {
              tracking = false;
              return;
            }
            if (dy > 6 && (startedOnDragZone || !hasScrolledAncestor(ev.target, sheet))) {
              dragging = true;
              clearSheetTimers(sheet);
              sheet.classList.add("no-open-anim");
              backdrop.classList.add("no-open-anim");
              sheet.classList.remove("is-snapping-back");
              backdrop.classList.remove("is-snapping-back");
              sheet.classList.add("is-dragging");
            } else {
              return;
            }
          }

          const now = performance.now();
          if (now - lastTime > 12) {
            prevY = lastY;
            prevTime = lastTime;
          }
          lastY = t.clientY;
          lastTime = now;

          if (ev.cancelable) ev.preventDefault();
          applyDragVisual(dy);
        },
        { passive: false }
      );

      sheet.addEventListener("touchend", () => finishDrag(false), { passive: true });
      sheet.addEventListener("touchcancel", () => finishDrag(true), { passive: true });

      // Mouse drag on the handle bar (desktop convenience & testing)
      if (handle) {
        const onMouseMove = (ev) => {
          if (!tracking) return;
          const dy = ev.clientY - startY;
          if (!dragging) {
            if (Math.abs(dy) < 4) return;
            dragging = true;
            clearSheetTimers(sheet);
            sheet.classList.add("no-open-anim");
            backdrop.classList.add("no-open-anim");
            sheet.classList.remove("is-snapping-back");
            backdrop.classList.remove("is-snapping-back");
            sheet.classList.add("is-dragging");
          }
          const now = performance.now();
          if (now - lastTime > 12) {
            prevY = lastY;
            prevTime = lastTime;
          }
          lastY = ev.clientY;
          lastTime = now;
          applyDragVisual(dy);
        };
        const onMouseUp = () => {
          window.removeEventListener("mousemove", onMouseMove);
          window.removeEventListener("mouseup", onMouseUp);
          finishDrag(false);
        };
        handle.addEventListener("mousedown", (ev) => {
          if (ev.button !== 0 || backdrop.classList.contains("hidden")) return;
          if (backdrop.classList.contains("is-dismissing")) return;
          tracking = true;
          dragging = false;
          startedOnDragZone = true;
          startX = ev.clientX;
          startY = ev.clientY;
          lastY = ev.clientY;
          prevY = ev.clientY;
          lastTime = performance.now();
          prevTime = lastTime;
          currentDy = 0;
          window.addEventListener("mousemove", onMouseMove);
          window.addEventListener("mouseup", onMouseUp);
        });
      }
    }

    overlays.forEach((backdrop) => {
      if (backdrop.classList.contains("sheet-backdrop")) {
        attachSheetSwipe(backdrop);
      }
    });
  }

  // ============================================================================
  // 13. Initialization
  // ============================================================================

  function init() {
    applyTheme();
    if (window.TripI18n) {
      window.TripI18n.applyDomTranslations(document);
    }
    initCategoryPresets();
    setupEvents();
    recalculateState({ skipAutoSync: true });
    renderProfileHeader();
    setView(true);
    if (state.pendingJoin) {
      showJoinSharedTripDialog("signin");
    }
    initFirebase();
  }

  init();
})();
