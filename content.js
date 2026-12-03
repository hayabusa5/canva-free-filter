(() => {
  "use strict";

  const ROOT_ID = "canva-free-filter-root";
  const POSITION_KEY = "canvaFreeFilterPosition";
  const CARD_MARKER = "data-canva-free-filter-card";
  const PREMIUM_LABELS = /pro|premium|有料|プレミアム|王冠|クラウン/i;
  const CROWN_PATH = /M7\.51\s*4\.87/;

  const state = {
    enabled: true,
    mode: "hide",
    panelOpen: true,
    total: 0,
    premium: 0,
    unknown: 0,
    scanTimer: null,
    observer: null,
  };

  const storage = {
    get(keys) {
      return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
    },
    set(values) {
      return new Promise((resolve) => chrome.storage.local.set(values, resolve));
    },
  };

  function createElement(tag, attrs = {}, text = "") {
    const element = document.createElement(tag);
    Object.entries(attrs).forEach(([key, value]) => {
      if (key === "class") element.className = value;
      else if (key === "textContent") element.textContent = value;
      else element.setAttribute(key, value);
    });
    if (text) element.textContent = text;
    return element;
  }

  function cardFor(addButton) {
    let node = addButton;
    for (let depth = 0; depth < 7 && node; depth += 1) {
      const hasDetails = node.querySelector?.('[aria-label*="詳細ポップアップを表示"]');
      const hasPreview = node.querySelector?.("img, video, [role=img]");
      if (hasDetails && hasPreview) return node;
      node = node.parentElement;
    }
    return addButton.closest("[role=group]") || addButton.parentElement;
  }

  function isPremium(card, addButton) {
    const cardText = [
      card?.innerText || "",
      card?.getAttribute?.("aria-label") || "",
      addButton?.getAttribute?.("aria-label") || "",
    ].join(" ");

    if (PREMIUM_LABELS.test(cardText)) return true;

    const crownPath = Array.from(card?.querySelectorAll?.("svg path") || []).some((path) =>
      CROWN_PATH.test(path.getAttribute("d") || "")
    );
    return crownPath;
  }

  function setCardState(card, cardState) {
    if (!card || !(card instanceof HTMLElement)) return;
    if (card.dataset.cfOriginalDisplay === undefined) {
      card.dataset.cfOriginalDisplay = card.style.display || "";
    }

    card.dataset.canvaFreeFilterCard = cardState;
    card.classList.toggle("canva-free-filter-premium", cardState === "premium");
    card.classList.toggle("canva-free-filter-hidden", state.enabled && state.mode === "hide" && cardState === "premium");
    card.classList.toggle("canva-free-filter-dimmed", state.enabled && state.mode === "dim" && cardState === "premium");

    if (state.enabled && state.mode === "hide" && cardState === "premium") {
      card.style.display = "none";
    } else {
      card.style.display = card.dataset.cfOriginalDisplay;
    }
  }

  function updateSummary() {
    const summary = document.querySelector(`#${ROOT_ID} [data-role="summary"]`);
    const status = document.querySelector(`#${ROOT_ID} [data-role="status"]`);
    if (!summary || !status) return;

    summary.textContent = `${state.premium}件の有料素材を${state.enabled ? (state.mode === "hide" ? "非表示" : "薄く表示") : "そのまま表示"}`;
    status.textContent = state.unknown > 0
      ? `無料候補 ${Math.max(state.total - state.premium - state.unknown, 0)} ／ 未判定 ${state.unknown}`
      : `無料候補 ${Math.max(state.total - state.premium, 0)}`;
    status.className = state.unknown > 0 ? "cf-status cf-status-warn" : "cf-status";

    const toggle = document.querySelector(`#${ROOT_ID} [data-action="toggle"]`);
    if (toggle) {
      toggle.setAttribute("aria-pressed", String(state.enabled));
      toggle.classList.toggle("is-on", state.enabled);
      toggle.querySelector("[data-role=toggle-label]").textContent = state.enabled ? "無料だけ表示" : "すべて表示";
    }
  }

  function scanCards() {
    state.total = 0;
    state.premium = 0;
    state.unknown = 0;

    const seen = new Set();
    const addButtons = document.querySelectorAll('[aria-label*="キャンバスに追加"]');
    addButtons.forEach((addButton) => {
      const card = cardFor(addButton);
      if (!card || seen.has(card)) return;
      seen.add(card);
      state.total += 1;

      const premium = isPremium(card, addButton);
      const hasSignal = premium || card.querySelector("img, video, [role=img]");
      const cardState = premium ? "premium" : (hasSignal ? "free" : "unknown");
      if (cardState === "premium") state.premium += 1;
      if (cardState === "unknown") state.unknown += 1;
      setCardState(card, cardState);
    });

    updateSummary();
  }

  function scheduleScan() {
    if (state.scanTimer) return;
    state.scanTimer = window.setTimeout(() => {
      state.scanTimer = null;
      scanCards();
    }, 140);
  }

  function setEnabled(enabled) {
    state.enabled = enabled;
    storage.set({ canvaFreeFilterEnabled: enabled });
    scanCards();
  }

  function setMode(mode) {
    state.mode = mode;
    storage.set({ canvaFreeFilterMode: mode });
    scanCards();
  }

  function closeStandardFilterIfOpen() {
    const button = Array.from(document.querySelectorAll("button")).find((candidate) =>
      candidate.getAttribute("aria-label") === "フィルターを隠す"
    );
    button?.click();
  }

  function openStandardFilter() {
    const button = Array.from(document.querySelectorAll("button")).find((candidate) =>
      candidate.getAttribute("aria-label") === "フィルターを表示"
    );
    if (button) button.click();
  }

  function enablePanelMovement(root, handle, savedPosition) {
    let position = Number.isFinite(savedPosition?.x) && Number.isFinite(savedPosition?.y) ? savedPosition : null;
    let drag = null;

    function renderPosition() {
      const viewport = document.documentElement;
      const { width, height } = root.getBoundingClientRect();
      const maxX = Math.max(0, viewport.clientWidth - width);
      const maxY = Math.max(0, viewport.clientHeight - height);
      const target = drag?.position ?? position ?? { x: maxX - 18, y: 72 };
      const x = Math.min(maxX, Math.max(0, target.x));
      const y = Math.min(maxY, Math.max(0, target.y));
      root.style.left = `${x}px`;
      root.style.top = `${y}px`;
      return { x, y };
    }

    function savePosition() {
      position = renderPosition();
      storage.set({ [POSITION_KEY]: position });
    }

    handle.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0 || drag) return;
      const panel = root.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        panelX: panel.left,
        panelY: panel.top,
        position: null,
      };
      handle.setPointerCapture(event.pointerId);
    });

    handle.addEventListener("pointermove", (event) => {
      if (event.pointerId !== drag?.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.position && Math.hypot(dx, dy) < 4) return;
      drag.position = { x: drag.panelX + dx, y: drag.panelY + dy };
      root.classList.add("is-dragging");
      renderPosition();
    });

    function finishDrag(event) {
      if (event.pointerId !== drag?.pointerId) return;
      if (event.type === "pointerup" && drag.position) savePosition();
      drag = null;
      root.classList.remove("is-dragging");
      renderPosition();
    }

    handle.addEventListener("pointerup", finishDrag);
    handle.addEventListener("pointercancel", finishDrag);
    handle.addEventListener("lostpointercapture", finishDrag);

    const arrowOffsets = new Map([
      ["ArrowLeft", { x: -16, y: 0 }],
      ["ArrowRight", { x: 16, y: 0 }],
      ["ArrowUp", { x: 0, y: -16 }],
      ["ArrowDown", { x: 0, y: 16 }],
    ]);
    handle.addEventListener("keydown", (event) => {
      const offset = arrowOffsets.get(event.key);
      if (!offset || drag) return;
      event.preventDefault();
      event.stopPropagation();
      const panel = root.getBoundingClientRect();
      position = { x: panel.left + offset.x, y: panel.top + offset.y };
      savePosition();
    });

    window.addEventListener("resize", renderPosition);
    renderPosition();
    return renderPosition;
  }

  function buildPanel(savedPosition) {
    if (document.getElementById(ROOT_ID)) return;

    const root = createElement("section", {
      id: ROOT_ID,
      "aria-label": "Canva Free Filter",
    });
    const header = createElement("div", { class: "cf-header" });
    const moveLabel = "Canva Free Filter をドラッグまたは矢印キーで移動";
    const handle = createElement("button", { class: "cf-title", type: "button", "aria-label": moveLabel, title: moveLabel });
    handle.append(createElement("span", { class: "cf-grip", "aria-hidden": "true" }, "⠿"));
    handle.append(createElement("span", { class: "cf-title-text" }, "Canva Free Filter"));
    const panelButton = createElement("button", { class: "cf-icon-button", type: "button", "data-action": "panel", "aria-label": "パネルを折りたたむ" }, "−");
    header.append(handle, panelButton);

    const body = createElement("div", { class: "cf-body" });
    const intro = createElement("p", { class: "cf-intro" }, "有料素材を目に入れず、使える素材だけを探します。");
    const toggle = createElement("button", { class: "cf-toggle is-on", type: "button", "data-action": "toggle", "aria-pressed": "true" });
    const toggleDot = createElement("span", { class: "cf-toggle-dot", "aria-hidden": "true" });
    const toggleLabel = createElement("span", { "data-role": "toggle-label" }, "無料だけ表示");
    toggle.append(toggleDot, toggleLabel);

    const modeLabel = createElement("span", { class: "cf-label" }, "有料素材の扱い");
    const modeGroup = createElement("div", { class: "cf-segmented", role: "group", "aria-label": "有料素材の扱い" });
    const hideMode = createElement("button", { type: "button", "data-action": "mode-hide", class: "is-selected" }, "非表示");
    const dimMode = createElement("button", { type: "button", "data-action": "mode-dim" }, "薄く残す");
    modeGroup.append(hideMode, dimMode);

    const summary = createElement("div", { class: "cf-summary", "data-role": "summary" }, "スキャン中…");
    const status = createElement("div", { class: "cf-status", "data-role": "status" }, "素材を確認しています");
    const actions = createElement("div", { class: "cf-actions" });
    const rescanButton = createElement("button", { type: "button", class: "cf-secondary", "data-action": "rescan" }, "↻ 再スキャン");
    const nativeButton = createElement("button", { type: "button", class: "cf-secondary", "data-action": "native" }, "標準フィルター");
    actions.append(rescanButton, nativeButton);
    const note = createElement("p", { class: "cf-note" }, "王冠マークを検出した素材を有料として扱います。未判定の素材は消しません。");

    body.append(intro, toggle, modeLabel, modeGroup, summary, status, actions, note);
    root.append(header, body);
    document.body.append(root);
    const renderPanelPosition = enablePanelMovement(root, handle, savedPosition);

    root.addEventListener("click", (event) => {
      const action = event.target.closest("[data-action]")?.dataset.action;
      if (!action) return;
      if (action === "toggle") setEnabled(!state.enabled);
      if (action === "mode-hide") setMode("hide");
      if (action === "mode-dim") setMode("dim");
      if (action === "rescan") scanCards();
      if (action === "native") openStandardFilter();
      if (action === "panel") {
        state.panelOpen = !state.panelOpen;
        root.classList.toggle("is-collapsed", !state.panelOpen);
        panelButton.textContent = state.panelOpen ? "−" : "+";
        panelButton.setAttribute("aria-label", state.panelOpen ? "パネルを折りたたむ" : "パネルを開く");
        renderPanelPosition();
      }
    });

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type !== "canva-free-filter:toggle-panel") return;
      panelButton.click();
    });
  }

  async function start() {
    const saved = await storage.get(["canvaFreeFilterEnabled", "canvaFreeFilterMode", POSITION_KEY]);
    state.enabled = saved.canvaFreeFilterEnabled !== false;
    state.mode = saved.canvaFreeFilterMode === "dim" ? "dim" : "hide";
    buildPanel(saved[POSITION_KEY]);
    document.querySelector('[data-action="toggle"]')?.classList.toggle("is-on", state.enabled);
    document.querySelector('[data-role="toggle-label"]').textContent = state.enabled ? "無料だけ表示" : "すべて表示";
    document.querySelector('[data-action="mode-hide"]').classList.toggle("is-selected", state.mode === "hide");
    document.querySelector('[data-action="mode-dim"]').classList.toggle("is-selected", state.mode === "dim");
    scanCards();

    state.observer = new MutationObserver(scheduleScan);
    state.observer.observe(document.body, { childList: true, subtree: true });
  }

  start();
})();
