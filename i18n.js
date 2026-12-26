/**
 * Trip Expense Calculator — TH / EN Localization Engine (Web)
 * Persists user preference in localStorage ("trip_expense_lang") and
 * swaps static DOM nodes marked with data-en / data-en-placeholder /
 * data-en-title / data-en-aria / data-en-html cleanly without reload.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "trip_expense_lang";
  const listeners = new Set();

  function normalizeLang(raw) {
    return String(raw || "").toLowerCase() === "en" ? "en" : "th";
  }

  let currentLang = "th";
  try {
    currentLang = normalizeLang(localStorage.getItem(STORAGE_KEY));
  } catch (_) {
    currentLang = "th";
  }

  function getLang() {
    return currentLang;
  }

  function isEnglish() {
    return currentLang === "en";
  }

  function tr(th, en) {
    return currentLang === "en" ? en : th;
  }

  function categoryLabel(key, fallbackTh = "อื่นๆ") {
    switch (key) {
      case "food":
        return tr("อาหาร", "Food");
      case "drink":
        return tr("เครื่องดื่ม", "Drinks");
      case "transport":
      case "fuel":
        return tr("เดินทาง/น้ำมัน", "Transport / Fuel");
      case "lodging":
      case "hotel":
        return tr("ที่พัก", "Lodging");
      case "cafe":
        return tr("คาเฟ่/ของว่าง", "Cafe & Snacks");
      case "ticket":
        return tr("บัตร/กิจกรรม", "Tickets & Activities");
      case "supplies":
      case "shopping":
        return tr("ของใช้ส่วนกลาง", "Shared Supplies");
      case "other":
        return tr("อื่นๆ", "Other");
      default:
        return isEnglish() && fallbackTh === "อื่นๆ" ? "Other" : fallbackTh;
    }
  }

  function categoryChipLabel(key, fallbackTh = "อื่นๆ") {
    return categoryLabel(key, fallbackTh);
  }

  function categoryPlaceholder(key) {
    switch (key) {
      case "food":
        return tr("เช่น ค่าอาหาร, กับแกล้ม, หมูกระทะ", "e.g., Dinner, BBQ, Seafood");
      case "drink":
        return tr("เช่น เบียร์, น้ำแข็ง, เครื่องดื่ม", "e.g., Beer, Ice, Drinks");
      case "transport":
      case "fuel":
        return tr("เช่น ค่าน้ำมัน, ทางด่วน, ค่ารถ", "e.g., Gas, Tollway, Taxi");
      case "lodging":
      case "hotel":
        return tr("เช่น ค่าลานกางเต็นท์, โรงแรม, พูลวิลล่า", "e.g., Camp site, Hotel, Villa");
      case "cafe":
        return tr("เช่น กาแฟ, ชานม, ขนม", "e.g., Coffee, Tea, Snacks");
      case "ticket":
        return tr("เช่น ค่าเข้าอุทยาน, ตั๋วเรือ, กิจกรรม", "e.g., Park fee, Boat ticket, Activity");
      case "supplies":
      case "shopping":
        return tr("เช่น ถ่าน, ทิชชู่, ของใช้ 7-11", "e.g., Charcoal, Tissues, Groceries");
      default:
        return tr("เช่น ค่าใช้จ่ายเบ็ดเตล็ด", "e.g., Miscellaneous expense");
    }
  }

  function applyDomTranslations(root = document) {
    const en = isEnglish();
    if (document.documentElement) {
      document.documentElement.lang = currentLang;
    }

    // Document <title>
    const titleEl = document.querySelector("title[data-en]");
    if (titleEl) {
      if (titleEl.dataset.th === undefined) {
        titleEl.dataset.th = titleEl.textContent || "";
      }
      document.title = en ? titleEl.dataset.en : titleEl.dataset.th;
    }

    // Text content
    root.querySelectorAll("[data-en]").forEach((el) => {
      if (el.tagName === "TITLE") return;
      if (el.dataset.th === undefined) {
        el.dataset.th = el.textContent || "";
      }
      el.textContent = en ? el.dataset.en : el.dataset.th;
    });

    // Rich HTML content (e.g., bold tags inside paragraphs)
    root.querySelectorAll("[data-en-html]").forEach((el) => {
      if (el.dataset.thHtml === undefined) {
        el.dataset.thHtml = el.innerHTML;
      }
      el.innerHTML = en ? el.dataset.enHtml : el.dataset.thHtml;
    });

    // Placeholders
    root.querySelectorAll("[data-en-placeholder]").forEach((el) => {
      if (el.dataset.thPlaceholder === undefined) {
        el.dataset.thPlaceholder = el.getAttribute("placeholder") || "";
      }
      el.setAttribute("placeholder", en ? el.dataset.enPlaceholder : el.dataset.thPlaceholder);
    });

    // Titles (tooltips)
    root.querySelectorAll("[data-en-title]").forEach((el) => {
      if (el.dataset.thTitle === undefined) {
        el.dataset.thTitle = el.getAttribute("title") || "";
      }
      el.setAttribute("title", en ? el.dataset.enTitle : el.dataset.thTitle);
    });

    // aria-label
    root.querySelectorAll("[data-en-aria]").forEach((el) => {
      if (el.dataset.thAria === undefined) {
        el.dataset.thAria = el.getAttribute("aria-label") || "";
      }
      el.setAttribute("aria-label", en ? el.dataset.enAria : el.dataset.thAria);
    });

    // Update all language toggle button labels (show target language to switch to)
    root.querySelectorAll(".hero-lang-btn").forEach((btn) => {
      btn.textContent = en ? "TH" : "EN";
      const label = en ? "Switch language to Thai" : "เปลี่ยนภาษาเป็นอังกฤษ";
      btn.setAttribute("title", label);
      btn.setAttribute("aria-label", label);
    });
  }

  function setLang(nextLang) {
    const normalized = normalizeLang(nextLang);
    currentLang = normalized;
    try {
      localStorage.setItem(STORAGE_KEY, normalized);
    } catch (_) {}
    applyDomTranslations(document);
    listeners.forEach((fn) => {
      try {
        fn(currentLang);
      } catch (_) {}
    });
    return currentLang;
  }

  function toggleLang() {
    return setLang(currentLang === "en" ? "th" : "en");
  }

  function onChange(fn) {
    if (typeof fn === "function") listeners.add(fn);
    return () => listeners.delete(fn);
  }

  if (document.documentElement) {
    document.documentElement.lang = currentLang;
  }

  window.TripI18n = {
    getLang,
    isEnglish,
    setLang,
    toggleLang,
    tr,
    categoryLabel,
    categoryChipLabel,
    categoryPlaceholder,
    applyDomTranslations,
    onChange
  };
})();
