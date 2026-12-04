// @ts-check
(function () {
  "use strict";

  const STORAGE_KEY = "rustbook-ptbr-progress-v1";
  const RESUME_FLAG_KEY = "rustbook-ptbr-resume-pending";
  const BANNER_DISMISSED_KEY = "rustbook-ptbr-banner-dismissed";
  const BLOCK_SELECTOR = "p, h1, h2, h3, h4, h5, h6, pre, blockquote, table, figure, li";
  const COMPLETED_THRESHOLD = 0.85;

  const pathname = window.location.pathname;
  if (pathname.endsWith("/print.html") || pathname.endsWith("/toc.html")) {
    return;
  }

  /** @returns {string} */
  function getBookRootUrl() {
    const root = typeof path_to_root === "string" ? path_to_root : "";
    return new URL(root || "./", window.location.href).href;
  }

  const BOOK_ROOT_URL = getBookRootUrl();

  /**
   * @param {string} href
   * @returns {string}
   */
  function normalizePageKey(href) {
    try {
      const abs = new URL(href, window.location.href).href;
      if (!abs.startsWith(BOOK_ROOT_URL)) {
        return abs.split("#")[0].split("?")[0];
      }
      let rel = abs.slice(BOOK_ROOT_URL.length).split("#")[0].split("?")[0];
      if (rel === "" || rel === "index.html") {
        const firstLink = document.querySelector("#mdbook-sidebar ol.chapter a[href]");
        if (firstLink instanceof HTMLAnchorElement) {
          const firstAbs = new URL(firstLink.href, window.location.href).href;
          if (firstAbs.startsWith(BOOK_ROOT_URL)) {
            rel = firstAbs.slice(BOOK_ROOT_URL.length).split("#")[0].split("?")[0];
          }
        }
      }
      return rel;
    } catch (_) {
      return "";
    }
  }

  /** @returns {{ lastPosition: any, chapters: Record<string, number> }} */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { lastPosition: null, chapters: {} };
      const parsed = JSON.parse(raw);
      return {
        lastPosition: parsed && typeof parsed.lastPosition === "object" ? parsed.lastPosition : null,
        chapters: parsed && typeof parsed.chapters === "object" && parsed.chapters ? parsed.chapters : {},
      };
    } catch (_) {
      return { lastPosition: null, chapters: {} };
    }
  }

  /** @param {{ lastPosition: any, chapters: Record<string, number> }} state */
  function saveState(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignore storage quota / private mode errors
    }
  }

  /** @returns {Array<{ key: string, title: string, link: HTMLAnchorElement }>} */
  function getTocChapters() {
    const links = Array.from(document.querySelectorAll("#mdbook-sidebar ol.chapter a[href]"));
    const seen = new Set();
    const chapters = [];
    for (const el of links) {
      if (!(el instanceof HTMLAnchorElement)) continue;
      const key = normalizePageKey(el.href);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      chapters.push({
        key,
        title: (el.textContent || "").replace(/\s+/g, " ").trim(),
        link: el,
      });
    }
    return chapters;
  }

  /** @returns {number} 0..1 */
  function getCurrentPageScrollProgress() {
    const doc = document.documentElement;
    const maxScroll = doc.scrollHeight - window.innerHeight;
    if (maxScroll <= 20) {
      return 1;
    }
    return Math.min(1, Math.max(0, window.scrollY / maxScroll));
  }

  /** @returns {HTMLElement[]} */
  function getContentBlocks() {
    const main = document.querySelector("#mdbook-content main");
    if (!main) return [];
    const nodes = Array.from(main.querySelectorAll(BLOCK_SELECTOR));
    return nodes.filter((el) => {
      if (!(el instanceof HTMLElement)) return false;
      const rect = el.getBoundingClientRect();
      return rect.height > 0 && rect.width > 0;
    });
  }

  /** @param {string} text */
  function normalizeSnippet(text) {
    return (text || "").replace(/\s+/g, " ").trim().slice(0, 60);
  }

  /**
   * Captures the exact element centered in the viewport.
   * @param {string} currentKey
   * @param {string} currentTitle
   */
  function captureCurrentPosition(currentKey, currentTitle) {
    const blocks = getContentBlocks();
    const centerY = window.innerHeight / 2;
    let bestEl = null;
    let bestIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < blocks.length; i++) {
      const el = blocks[i];
      const rect = el.getBoundingClientRect();
      if (rect.top <= centerY && rect.bottom >= centerY) {
        // Prefer innermost/smallest block containing the viewport center
        const score = rect.height;
        if (score < bestScore) {
          bestScore = score;
          bestEl = el;
          bestIdx = i;
        }
      }
    }

    if (!bestEl && blocks.length > 0) {
      for (let i = 0; i < blocks.length; i++) {
        const el = blocks[i];
        const rect = el.getBoundingClientRect();
        const dist = centerY < rect.top ? rect.top - centerY : centerY - rect.bottom;
        if (dist < bestScore) {
          bestScore = dist;
          bestEl = el;
          bestIdx = i;
        }
      }
    }

    let elementProgress = 0.5;
    let elementTag = "";
    let elementSnippet = "";

    if (bestEl) {
      const rect = bestEl.getBoundingClientRect();
      elementProgress = rect.height > 0 ? Math.min(1, Math.max(0, (centerY - rect.top) / rect.height)) : 0;
      elementTag = bestEl.tagName;
      elementSnippet = normalizeSnippet(bestEl.textContent || "");
    }

    const doc = document.documentElement;
    const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);

    return {
      page: currentKey,
      title: currentTitle,
      elementIndex: bestIdx,
      elementTag,
      elementSnippet,
      elementProgress,
      scrollY: Math.round(window.scrollY),
      scrollRatio: Math.min(1, Math.max(0, window.scrollY / maxScroll)),
      updatedAt: Date.now(),
    };
  }

  /**
   * Restores scroll so the saved element spot is centered on screen.
   * @param {any} pos
   * @param {boolean} smooth
   */
  function restorePosition(pos, smooth) {
    if (!pos) return false;
    const blocks = getContentBlocks();
    let targetEl = null;

    if (typeof pos.elementIndex === "number" && pos.elementIndex >= 0 && pos.elementIndex < blocks.length) {
      const candidate = blocks[pos.elementIndex];
      const candSnippet = normalizeSnippet(candidate.textContent || "");
      if (
        (!pos.elementTag || candidate.tagName === pos.elementTag) &&
        (!pos.elementSnippet || candSnippet === pos.elementSnippet)
      ) {
        targetEl = candidate;
      }
    }

    if (!targetEl && pos.elementSnippet) {
      targetEl = blocks.find((el) => normalizeSnippet(el.textContent || "") === pos.elementSnippet) || null;
    }

    let targetY = null;
    if (targetEl) {
      const rect = targetEl.getBoundingClientRect();
      const progress = typeof pos.elementProgress === "number" ? pos.elementProgress : 0.5;
      const pointY = rect.top + window.scrollY + rect.height * progress;
      targetY = Math.max(0, pointY - window.innerHeight / 2);
    } else if (typeof pos.scrollRatio === "number") {
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      targetY = pos.scrollRatio * maxScroll;
    } else if (typeof pos.scrollY === "number") {
      targetY = pos.scrollY;
    }

    if (targetY !== null) {
      window.scrollTo({ top: targetY, behavior: smooth ? "smooth" : "auto" });
      if (targetEl) {
        targetEl.classList.remove("rustbook-resume-highlight");
        // Force reflow to restart animation if already applied
        void targetEl.offsetWidth;
        targetEl.classList.add("rustbook-resume-highlight");
        window.setTimeout(() => {
          targetEl && targetEl.classList.remove("rustbook-resume-highlight");
        }, 2500);
      }
      return true;
    }
    return false;
  }

  /**
   * @param {ReturnType<typeof getTocChapters>} chapters
   * @param {Record<string, number>} chapterProgressMap
   */
  function computeTotalStats(chapters, chapterProgressMap) {
    if (chapters.length === 0) {
      return { percent: 0, completed: 0, total: 0 };
    }
    let sum = 0;
    let completed = 0;
    for (const ch of chapters) {
      const p = Math.min(1, Math.max(0, chapterProgressMap[ch.key] || 0));
      sum += p >= COMPLETED_THRESHOLD ? 1 : p;
      if (p >= COMPLETED_THRESHOLD) completed++;
    }
    const percent = Math.round((sum / chapters.length) * 100);
    return { percent, completed, total: chapters.length };
  }

  function init() {
    const chapters = getTocChapters();
    const currentKey = normalizePageKey(window.location.href);
    const currentChapter = chapters.find((c) => c.key === currentKey);
    const currentTitle = currentChapter
      ? currentChapter.title
      : (document.title || "").replace(/\s*-\s*A Linguagem de Programação Rust\s*$/, "").trim();

    let state = loadState();
    let isRestoring = false;
    let hasUserInteracted = false;

    // 1. Add top thin page progress bar inside #mdbook-menu-bar
    const menuBar = document.getElementById("mdbook-menu-bar");
    let pageProgressFill = null;
    if (menuBar) {
      const track = document.createElement("div");
      track.id = "rustbook-page-progress-track";
      pageProgressFill = document.createElement("div");
      pageProgressFill.id = "rustbook-page-progress-fill";
      track.appendChild(pageProgressFill);
      menuBar.appendChild(track);
    }

    // 2. Add sidebar total progress widget
    const sidebarScrollbox = document.querySelector("#mdbook-sidebar mdbook-sidebar-scrollbox");
    let sidebarWidget = null;
    if (sidebarScrollbox) {
      sidebarWidget = document.createElement("div");
      sidebarWidget.id = "rustbook-sidebar-progress";
      sidebarScrollbox.insertBefore(sidebarWidget, sidebarScrollbox.firstChild);
    }

    // 3. Add menu-bar progress button & popover
    const rightButtons = document.querySelector("#mdbook-menu-bar .right-buttons");
    let toggleBtn = null;
    let popover = null;
    if (rightButtons) {
      const wrapper = document.createElement("div");
      wrapper.className = "rustbook-progress-wrapper";

      toggleBtn = document.createElement("button");
      toggleBtn.id = "rustbook-progress-toggle";
      toggleBtn.type = "button";
      toggleBtn.title = "Progresso de leitura e marcador";
      toggleBtn.setAttribute("aria-label", "Progresso de leitura e marcador");
      toggleBtn.setAttribute("aria-haspopup", "true");
      toggleBtn.setAttribute("aria-expanded", "false");
      toggleBtn.innerHTML =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 512" aria-hidden="true">' +
        '<path d="M0 48V487.7C0 501.1 10.9 512 24.3 512c5 0 9.9-1.5 14-4.4L192 400 345.7 507.6c4.1 2.9 9 4.4 14 4.4c13.4 0 24.3-10.9 24.3-24.3V48c0-26.5-21.5-48-48-48H48C21.5 0 0 21.5 0 48z"/>' +
        "</svg>" +
        '<span class="rustbook-progress-pct-label">0%</span>';

      popover = document.createElement("div");
      popover.id = "rustbook-progress-popover";
      popover.setAttribute("role", "dialog");
      popover.setAttribute("aria-label", "Progresso de leitura");

      wrapper.appendChild(toggleBtn);
      wrapper.appendChild(popover);
      rightButtons.insertBefore(wrapper, rightButtons.firstChild);

      toggleBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const isOpen = popover.classList.toggle("open");
        toggleBtn.setAttribute("aria-expanded", String(isOpen));
      });

      document.addEventListener("click", (e) => {
        if (popover.classList.contains("open") && !wrapper.contains(/** @type {Node} */ (e.target))) {
          popover.classList.remove("open");
          toggleBtn.setAttribute("aria-expanded", "false");
        }
      });

      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && popover.classList.contains("open")) {
          popover.classList.remove("open");
          toggleBtn.setAttribute("aria-expanded", "false");
        }
      });
    }

    /** @param {any} targetPos */
    function navigateOrJumpToPosition(targetPos) {
      if (!targetPos || !targetPos.page) return;
      if (targetPos.page === currentKey) {
        isRestoring = true;
        restorePosition(targetPos, true);
        window.setTimeout(() => {
          isRestoring = false;
        }, 500);
        if (popover) {
          popover.classList.remove("open");
          toggleBtn && toggleBtn.setAttribute("aria-expanded", "false");
        }
      } else {
        try {
          sessionStorage.setItem(RESUME_FLAG_KEY, "1");
        } catch (_) {}
        window.location.href = BOOK_ROOT_URL + targetPos.page;
      }
    }

    function renderUI() {
      const stats = computeTotalStats(chapters, state.chapters);

      if (pageProgressFill) {
        pageProgressFill.style.width = `${Math.round(getCurrentPageScrollProgress() * 100)}%`;
      }

      if (toggleBtn) {
        const label = toggleBtn.querySelector(".rustbook-progress-pct-label");
        if (label) label.textContent = `${stats.percent}%`;
      }

      // Update sidebar checkmarks
      for (const ch of chapters) {
        const p = state.chapters[ch.key] || 0;
        ch.link.classList.toggle("rustbook-ch-done", p >= COMPLETED_THRESHOLD);
        ch.link.classList.toggle("rustbook-ch-started", p > 0 && p < COMPLETED_THRESHOLD);
      }

      // Update sidebar summary widget
      if (sidebarWidget) {
        const lp = state.lastPosition;
        sidebarWidget.innerHTML = "";

        const top = document.createElement("div");
        top.className = "rustbook-sidebar-progress-top";
        top.innerHTML = `<span>Progresso total</span><span class="rustbook-sidebar-progress-pct">${stats.percent}%</span>`;

        const track = document.createElement("div");
        track.className = "rustbook-bar-track";
        const fill = document.createElement("div");
        fill.className = "rustbook-bar-fill";
        fill.style.width = `${stats.percent}%`;
        track.appendChild(fill);

        const sub = document.createElement("div");
        sub.className = "rustbook-sidebar-progress-sub";
        sub.textContent = `${stats.completed} de ${stats.total} seções concluídas`;

        sidebarWidget.appendChild(top);
        sidebarWidget.appendChild(track);
        sidebarWidget.appendChild(sub);

        if (lp && lp.page) {
          const link = document.createElement("a");
          link.className = "rustbook-sidebar-resume-link";
          link.href = BOOK_ROOT_URL + lp.page;
          link.textContent = `↪ Retomar: ${lp.title || lp.page}`;
          link.addEventListener("click", (e) => {
            e.preventDefault();
            navigateOrJumpToPosition(lp);
          });
          sidebarWidget.appendChild(link);
        }
      }

      // Update popover content
      if (popover) {
        const lp = state.lastPosition;
        popover.innerHTML = "";

        const header = document.createElement("div");
        header.className = "rustbook-popover-header";
        header.innerHTML = `<span class="rustbook-popover-title">Progresso de Leitura</span><span class="rustbook-popover-percent">${stats.percent}%</span>`;

        const track = document.createElement("div");
        track.className = "rustbook-bar-track";
        const fill = document.createElement("div");
        fill.className = "rustbook-bar-fill";
        fill.style.width = `${stats.percent}%`;
        track.appendChild(fill);

        const meta = document.createElement("div");
        meta.className = "rustbook-popover-meta";
        meta.textContent = `${stats.completed} de ${stats.total} seções concluídas`;

        popover.appendChild(header);
        popover.appendChild(track);
        popover.appendChild(meta);

        if (lp && lp.page) {
          const savedBox = document.createElement("div");
          savedBox.className = "rustbook-popover-saved";

          const savedLabel = document.createElement("div");
          savedLabel.className = "rustbook-popover-saved-label";
          savedLabel.textContent = "Último ponto salvo";

          const savedChap = document.createElement("div");
          savedChap.className = "rustbook-popover-saved-chapter";
          savedChap.textContent = lp.title || lp.page;

          savedBox.appendChild(savedLabel);
          savedBox.appendChild(savedChap);

          if (lp.elementSnippet) {
            const snippet = document.createElement("div");
            snippet.className = "rustbook-popover-saved-snippet";
            snippet.textContent = `“${lp.elementSnippet}…”`;
            savedBox.appendChild(snippet);
          }
          popover.appendChild(savedBox);
        }

        const actions = document.createElement("div");
        actions.className = "rustbook-popover-actions";

        if (lp && lp.page) {
          const resumeBtn = document.createElement("button");
          resumeBtn.type = "button";
          resumeBtn.className = "rustbook-btn rustbook-btn-primary";
          resumeBtn.textContent = "Ir para onde parei";
          resumeBtn.addEventListener("click", () => navigateOrJumpToPosition(lp));
          actions.appendChild(resumeBtn);
        }

        const saveNowBtn = document.createElement("button");
        saveNowBtn.type = "button";
        saveNowBtn.className = "rustbook-btn";
        saveNowBtn.textContent = "Salvar posição atual";
        saveNowBtn.addEventListener("click", () => {
          state.lastPosition = captureCurrentPosition(currentKey, currentTitle);
          const pagePct = getCurrentPageScrollProgress();
          state.chapters[currentKey] = Math.max(state.chapters[currentKey] || 0, pagePct);
          saveState(state);
          renderUI();
          const btn = popover.querySelector(".rustbook-btn:not(.rustbook-btn-primary):not(.rustbook-btn-danger)");
          if (btn) {
            btn.textContent = "Posição salva ✓";
          }
        });
        actions.appendChild(saveNowBtn);

        let confirmReset = false;
        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "rustbook-btn rustbook-btn-danger";
        resetBtn.textContent = "Limpar progresso";
        resetBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          if (!confirmReset) {
            confirmReset = true;
            resetBtn.textContent = "Confirmar limpeza?";
            return;
          }
          state = { lastPosition: null, chapters: {} };
          saveState(state);
          const banner = document.getElementById("rustbook-resume-banner");
          if (banner) banner.remove();
          renderUI();
        });
        actions.appendChild(resetBtn);

        popover.appendChild(actions);
      }
    }

    // 4. Handle restoration or resume banner
    let pendingResume = false;
    try {
      if (sessionStorage.getItem(RESUME_FLAG_KEY) === "1") {
        pendingResume = true;
        sessionStorage.removeItem(RESUME_FLAG_KEY);
      }
    } catch (_) {}

    const hasHash = Boolean(window.location.hash && window.location.hash.length > 1);
    const lp = state.lastPosition;

    if (lp && lp.page === currentKey && !hasHash && (pendingResume || window.scrollY < 20)) {
      isRestoring = true;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          restorePosition(lp, false);
          renderUI();
          window.setTimeout(() => {
            isRestoring = false;
          }, 400);
        });
      });
    } else if (lp && lp.page && lp.page !== currentKey) {
      let bannerDismissed = false;
      try {
        bannerDismissed = sessionStorage.getItem(BANNER_DISMISSED_KEY) === "1";
      } catch (_) {}

      const main = document.querySelector("#mdbook-content main");
      if (main && !bannerDismissed) {
        const stats = computeTotalStats(chapters, state.chapters);
        const banner = document.createElement("div");
        banner.id = "rustbook-resume-banner";

        const info = document.createElement("div");
        info.className = "rustbook-banner-info";
        const label = document.createElement("div");
        label.className = "rustbook-banner-label";
        label.textContent = `Continuar leitura • ${stats.percent}% do livro`;
        const title = document.createElement("div");
        title.className = "rustbook-banner-title";
        title.textContent = lp.title || lp.page;
        info.appendChild(label);
        info.appendChild(title);

        const actions = document.createElement("div");
        actions.className = "rustbook-banner-actions";

        const goBtn = document.createElement("button");
        goBtn.type = "button";
        goBtn.className = "rustbook-btn rustbook-btn-primary";
        goBtn.textContent = "Continuar de onde parei";
        goBtn.addEventListener("click", () => navigateOrJumpToPosition(lp));

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "rustbook-banner-close";
        closeBtn.title = "Dispensar";
        closeBtn.setAttribute("aria-label", "Dispensar aviso");
        closeBtn.textContent = "×";
        closeBtn.addEventListener("click", () => {
          banner.remove();
          try {
            sessionStorage.setItem(BANNER_DISMISSED_KEY, "1");
          } catch (_) {}
        });

        actions.appendChild(goBtn);
        actions.appendChild(closeBtn);
        banner.appendChild(info);
        banner.appendChild(actions);
        main.insertBefore(banner, main.firstChild);
      }
    }

    // 5. Track scroll & save position automatically on user interaction
    let scrollTimer = null;
    function recordProgressAndPosition() {
      if (isRestoring) return;
      const pagePct = getCurrentPageScrollProgress();
      state.chapters[currentKey] = Math.max(state.chapters[currentKey] || 0, pagePct);
      if (hasUserInteracted) {
        state.lastPosition = captureCurrentPosition(currentKey, currentTitle);
      }
      saveState(state);
      renderUI();
    }

    const markInteracted = () => {
      if (!isRestoring) {
        hasUserInteracted = true;
      }
    };
    window.addEventListener("wheel", markInteracted, { passive: true });
    window.addEventListener("touchstart", markInteracted, { passive: true });
    window.addEventListener("keydown", markInteracted, { passive: true });

    window.addEventListener(
      "scroll",
      () => {
        if (isRestoring) return;
        hasUserInteracted = true;
        if (pageProgressFill) {
          pageProgressFill.style.width = `${Math.round(getCurrentPageScrollProgress() * 100)}%`;
        }
        if (scrollTimer !== null) {
          window.clearTimeout(scrollTimer);
        }
        scrollTimer = window.setTimeout(recordProgressAndPosition, 250);
      },
      { passive: true }
    );

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && hasUserInteracted) {
        recordProgressAndPosition();
      }
    });

    window.addEventListener("pagehide", () => {
      if (hasUserInteracted) {
        recordProgressAndPosition();
      }
    });

    // If the page is very short (no scrollbar) and user navigated here directly,
    // mark it as read only if they didn't just land on index/title-page with a saved position elsewhere.
    if (document.documentElement.scrollHeight - window.innerHeight <= 20) {
      if (!lp || lp.page === currentKey) {
        state.chapters[currentKey] = 1;
        saveState(state);
      }
    }

    renderUI();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
