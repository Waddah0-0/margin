(function () {
  "use strict";

  const root = document.documentElement;
  const themeButton = document.querySelector("#theme-toggle");
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  const compact = matchMedia("(max-width: 945px)");
  const menu = document.querySelector("#menu");
  const nav = document.querySelector("#navigation");

  function setMenu(open) {
    menu.setAttribute("aria-expanded", String(open));
  }

  menu.addEventListener("click", () => {
    const open = menu.getAttribute("aria-expanded") !== "true";
    setMenu(open);
    if (open) nav.querySelector("a").focus({ preventScroll: true });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
      setMenu(false);
      menu.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target)) setMenu(false);
  });
  document.addEventListener("focusin", (event) => {
    if (!nav.contains(event.target) && !menu.contains(event.target)) setMenu(false);
  });
  compact.addEventListener("change", () => setMenu(false));

  const navLinks = [...nav.querySelectorAll("a")];
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          for (const link of navLinks) {
            if (link.hash === "#" + entry.target.id) link.setAttribute("aria-current", "location");
            else link.removeAttribute("aria-current");
          }
        }
      },
      { rootMargin: "-15% 0px -55%" }
    );
    for (const section of document.querySelectorAll("main > section")) observer.observe(section);
  }

  // The displayed text is the source of truth for every copy button.
  const announcer = document.querySelector("#copy-announcer");
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const focused = document.activeElement;
      const field = document.createElement("textarea");
      field.value = text;
      field.style.cssText = "position:fixed;opacity:0;inset:0 auto auto 0";
      (document.querySelector("dialog[open]") || document.body).append(field);
      try {
        field.select();
        if (!document.execCommand("copy")) throw new Error("Copy failed");
      } finally {
        field.remove();
        focused.focus({ preventScroll: true });
      }
    }
  }

  document.addEventListener("click", async (event) => {
    const button = event.target.closest(".copy-link");
    if (!button) return;
    const source = document.querySelector(button.dataset.source);
    const text = source.textContent;
    let ok = true;
    try {
      await copyText(text);
    } catch {
      ok = false;
    }
    if (source.textContent !== text) return;
    clearTimeout(button.copyTimer);
    button.dataset.copied = String(ok);
    button.textContent = ok ? "Copied" : "Copy failed";
    announcer.textContent = ok
      ? "Copied to clipboard"
      : "Copy failed. Select the text to copy it manually.";
    button.copyTimer = setTimeout(() => resetCopy(button), 1800);
  });

  function resetCopy(button) {
    clearTimeout(button.copyTimer);
    button.textContent = "Copy";
    delete button.dataset.copied;
    announcer.textContent = "";
  }

  // Native dialogs manage focus trapping, Escape and return focus.
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (
        event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom
      )
        dialog.close();
    });
  }

  const demo = document.querySelector("#demo");
  const video = demo.querySelector("video");
  const chapters = [...demo.querySelectorAll("[data-start]")];
  // Some static servers send the whole MP4 without supporting byte ranges.
  // A local object URL lets the native controls and chapter links seek on them.
  let pendingChapter;
  let localVideo = false;
  const demoError = document.querySelector("#demo-error");
  video.addEventListener("error", () => {
    demoError.hidden = false;
  });
  video.addEventListener("canplay", async () => {
    const ranges = video.seekable;
    if ((!ranges.length || !ranges.end(0)) && !localVideo && location.protocol !== "file:") {
      localVideo = true;
      try {
        const response = await fetch(video.src);
        if (!response.ok) throw new Error("Video unavailable");
        const blob = await response.blob();
        const playing = !video.paused && demo.open;
        pendingChapter ??= video.currentTime;
        video.src = URL.createObjectURL(blob);
        video.load();
        if (playing) playTour();
      } catch {
        // The original stream can still play from the beginning.
        demoError.hidden = false;
      }
    } else if (pendingChapter !== undefined && ranges.length && ranges.end(0)) {
      video.currentTime = pendingChapter;
      pendingChapter = undefined;
    }
  });
  function playTour() {
    if (!demo.open) demo.showModal();
    video.play().catch(() => {
      // Native controls remain available if the browser blocks playback.
    });
  }
  for (const trigger of document.querySelectorAll("[data-demo]")) {
    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      playTour();
    });
  }
  demo.addEventListener("close", () => video.pause());
  for (const chapter of chapters) {
    chapter.addEventListener("click", () => {
      const start = Number(chapter.dataset.start);
      if (video.seekable.length && video.seekable.end(0) >= start) video.currentTime = start;
      else pendingChapter = start;
      playTour();
    });
  }
  video.addEventListener("timeupdate", () => {
    const current = chapters.filter((button) => video.currentTime >= Number(button.dataset.start)).pop();
    for (const button of chapters) {
      if (button === current) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    }
  });
  if (location.hash === "#demo") {
    demo.showModal();
    video.preload = "metadata";
  }

  // Share roving focus and selection between examples, screenshots and install modes.
  function bindTabs(list, render = () => {}, sharedPanel) {
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    const picker = document.createElement("div");
    picker.className = "picker";
    const choices = document.createElement("select");
    const label = list.getAttribute("aria-label");
    choices.setAttribute("aria-label", label);
    for (const tab of tabs) {
      const name = tab.querySelector(".run-item-name") || tab;
      choices.add(new Option(name.textContent.trim()));
    }
    picker.append(choices);
    for (const delta of [-1, 1]) {
      const step = document.createElement("button");
      step.className = "square";
      step.textContent = delta < 0 ? "←" : "→";
      step.setAttribute("aria-label", (delta < 0 ? "Previous" : "Next") + " option");
      step.addEventListener("click", () => {
        select(tabs[(choices.selectedIndex + delta + tabs.length) % tabs.length]);
      });
      picker.append(step);
    }
    choices.addEventListener("change", () => select(tabs[choices.selectedIndex]));
    list.before(picker);

    function select(tab) {
      choices.selectedIndex = tabs.indexOf(tab);
      for (const item of tabs) {
        const active = item === tab;
        item.tabIndex = active ? 0 : -1;
        item.setAttribute("aria-selected", String(active));
        if (!sharedPanel) document.getElementById(item.getAttribute("aria-controls")).hidden = !active;
      }
      if (sharedPanel) sharedPanel.setAttribute("aria-labelledby", tab.id);
      if (list.scrollWidth > list.clientWidth) {
        list.scrollLeft +=
          tab.getBoundingClientRect().left -
          list.getBoundingClientRect().left -
          (list.clientWidth - tab.offsetWidth) / 2;
      }
      render(tab);
    }
    tabs.forEach((tab, index) => {
      if (sharedPanel) {
        tab.id = sharedPanel.id + "-tab-" + index;
        tab.setAttribute("aria-controls", sharedPanel.id);
      }
      tab.addEventListener("click", () => select(tab));
      tab.addEventListener("keydown", (event) => {
        const vertical = list.getAttribute("aria-orientation") === "vertical";
        const prev = vertical ? "ArrowUp" : "ArrowLeft";
        const next = vertical ? "ArrowDown" : "ArrowRight";
        const positions = { Home: 0, End: tabs.length - 1, [prev]: index - 1, [next]: index + 1 };
        if (!Object.hasOwn(positions, event.key)) return;
        event.preventDefault();
        const target = tabs[(positions[event.key] + tabs.length) % tabs.length];
        target.focus({ preventScroll: true });
        select(target);
      });
    });
    select(tabs[0]);
  }

  bindTabs(document.querySelector("#workbench .tabs"));
  for (const link of document.querySelectorAll("[data-example]")) {
    link.addEventListener("click", () => {
      const tab = document.querySelector('[data-wb-tab="' + link.dataset.example + '"]');
      tab.click();
      const target = compact.matches ? document.querySelector("#workbench select") : tab;
      target.focus({ preventScroll: true });
    });
  }

  // On narrow screens the note would otherwise appear several viewports below its source.
  const note = document.querySelector("#note");
  document.querySelector("#workbench").addEventListener("click", (event) => {
    const trigger = event.target.closest(".fact, .cg-row, .sl-row");
    if (!trigger || !compact.matches) return;
    const panel = trigger.closest(".wb-split");
    const aside = panel.querySelector(".wb-margin");
    note.append(aside);
    note.showModal();
    note.scrollTop = 0;
    note.addEventListener("close", () => panel.append(aside), { once: true });
  });

  /* ---- Fine Print: Interactive Contract Margin Notes ---------------------------------- */
  const fpNotes = {
    revisions: {
      tag: "High risk · Open-ended scope",
      tone: "red",
      loc: "C004 · ¶4",
      title: "Unlimited revisions",
      explain:
        "The client decides when the work is finished. The contract sets no limit on the number of changes they can request.",
      why: "Each extra round of edits costs you time, but the fee stays the same.",
      askLabel: "Ask before signing",
      ask: "Can we include two rounds of revisions in the fee and agree on an hourly rate for extra changes?",
    },
    renewal: {
      tag: "High risk · Auto-renews",
      tone: "red",
      loc: "C008 · ¶8",
      title: "Automatic renewal",
      explain:
        "The agreement renews on its own for another full year unless you cancel in writing at least 60 days ahead.",
      why: "Missing the 60-day notice window locks you into another full term automatically.",
      askLabel: "Ask before signing",
      ask: "Can we switch renewal to written opt-in, or add a reminder before the cancellation window closes?",
    },
    ip: {
      tag: "High risk · Broad IP & unpaid transfer",
      tone: "red",
      loc: "C010 · ¶10",
      title: "Broad IP claim before payment",
      explain:
        "Transfers ownership of deliverables immediately on creation and reaches work created outside working hours.",
      why: "Without an off-hours carveout and payment condition, you lose leverage on unpaid invoices and risk side projects.",
      askLabel: "Ask before signing",
      ask: "Can we limit IP transfer strictly to project deliverables upon full payment, and exclude prior or personal projects?",
    },
    nda_ok: {
      tag: "Checked · NDA carveouts",
      tone: "blue",
      loc: "C012 · ¶12",
      title: "Standard NDA exceptions included",
      explain:
        "Excludes public information, prior knowledge, and independently developed work from confidentiality restrictions.",
      why: "The clause distinguishes confidential material from information you already had or developed yourself.",
      askLabel: "Status",
      ask: "See the exceptions in clause C012.",
    },
  };

  const fpButtons = document.querySelectorAll("[data-fp]");
  const fpEls = {
    tag: document.getElementById("fp-tag"),
    loc: document.getElementById("fp-loc"),
    title: document.getElementById("fp-title"),
    explain: document.getElementById("fp-explain"),
    why: document.getElementById("fp-why"),
    askLabel: document.getElementById("fp-ask-label"),
    ask: document.getElementById("fp-ask"),
    askCopy: document.getElementById("fp-ask-copy"),
  };

  function showFpNote(key) {
    const item = fpNotes[key];
    if (!item || !fpEls.tag) return;
    fpButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-fp") === key ? "true" : "false");
    });
    fpEls.tag.textContent = item.tag;
    fpEls.tag.setAttribute("data-tone", item.tone);
    fpEls.loc.textContent = item.loc;
    fpEls.title.textContent = item.title;
    fpEls.explain.textContent = item.explain;
    fpEls.why.textContent = item.why;
    fpEls.askLabel.textContent = item.askLabel;
    fpEls.ask.textContent = item.ask;
    if (fpEls.askCopy) {
      resetCopy(fpEls.askCopy);
      fpEls.askCopy.hidden = item.tone === "blue";
    }
  }

  fpButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      showFpNote(btn.getAttribute("data-fp"));
    });
  });

  /* ---- Data Storyteller: Interactive Crosshair Chart & Receipts ----------------------- */
  const chartSvg = document.getElementById("storyteller-chart");
  const chartValueEl = document.getElementById("chart-value");
  const chartMonthEl = document.getElementById("chart-month");

  const series = [
    ["2025-01", 4610],
    ["2025-02", 5280],
    ["2025-03", 4590],
    ["2025-04", 4620],
    ["2025-05", 5210],
    ["2025-06", 5628],
    ["2025-07", 5540],
    ["2025-08", 5710],
    ["2025-09", 5520],
    ["2025-10", 6790],
    ["2025-11", 6320],
    ["2025-12", 6539],
    ["2026-01", 8280],
    ["2026-02", 7720],
    ["2026-03", 7260],
    ["2026-04", 8610],
    ["2026-05", 7233],
    ["2026-06", 9826],
  ];

  function buildChart() {
    if (!chartSvg) return;
    const ns = "http://www.w3.org/2000/svg";
    const padL = 40;
    const padR = 12;
    const padT = 14;
    const padB = 28;
    const w = 640;
    const h = 184;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const maxY = 10500;

    function xFor(i) {
      return padL + (i / (series.length - 1)) * innerW;
    }
    function yFor(v) {
      return padT + innerH - (v / maxY) * innerH;
    }
    function el(tag, attrs) {
      const node = document.createElementNS(ns, tag);
      for (const k in attrs) node.setAttribute(k, String(attrs[k]));
      return node;
    }

    [0, 2500, 5000, 7500, 10000].forEach(function (val) {
      const y = yFor(val);
      chartSvg.appendChild(el("line", { x1: padL, x2: w - padR, y1: y, y2: y, class: "chart-grid" }));
      const lbl = el("text", {
        x: padL - 10,
        y: y + 4,
        "text-anchor": "end",
        class: "chart-axis",
      });
      lbl.textContent = val === 0 ? "0" : val / 1000 + "K";
      chartSvg.appendChild(lbl);
    });

    const pts = series.map(function (d, i) {
      return [xFor(i), yFor(d[1])];
    });
    const lineD = pts
      .map(function (p, i) {
        return (i === 0 ? "M" : "L") + p[0].toFixed(1) + " " + p[1].toFixed(1);
      })
      .join(" ");
    const areaD =
      lineD +
      " L" +
      pts[pts.length - 1][0].toFixed(1) +
      " " +
      yFor(0).toFixed(1) +
      " L" +
      pts[0][0].toFixed(1) +
      " " +
      yFor(0).toFixed(1) +
      " Z";

    chartSvg.appendChild(el("path", { d: areaD, class: "chart-fill" }));
    chartSvg.appendChild(el("path", { d: lineD, class: "chart-line" }));

    [0, 5, 11, 17].forEach(function (idx) {
      const lbl = el("text", {
        x: xFor(idx),
        y: h - 6,
        "text-anchor": idx === 0 ? "start" : idx === 17 ? "end" : "middle",
        class: "chart-axis",
      });
      lbl.textContent = series[idx][0];
      chartSvg.appendChild(lbl);
    });

    const lastIdx = series.length - 1;
    const crosshair = el("line", {
      x1: pts[lastIdx][0],
      x2: pts[lastIdx][0],
      y1: padT,
      y2: yFor(0),
      class: "chart-crosshair",
    });
    const dot = el("circle", {
      cx: pts[lastIdx][0],
      cy: pts[lastIdx][1],
      r: 5,
      class: "chart-dot",
    });
    chartSvg.appendChild(crosshair);
    chartSvg.appendChild(dot);

    let active = lastIdx;
    function setActive(index) {
      const i = Math.max(0, Math.min(series.length - 1, index));
      active = i;
      chartSvg.setAttribute("aria-valuenow", String(i + 1));
      chartSvg.setAttribute(
        "aria-valuetext",
        series[i][0] + ", $" + series[i][1].toLocaleString("en-US")
      );
      const p = pts[i];
      crosshair.setAttribute("x1", p[0].toFixed(1));
      crosshair.setAttribute("x2", p[0].toFixed(1));
      dot.setAttribute("cx", p[0].toFixed(1));
      dot.setAttribute("cy", p[1].toFixed(1));
      if (chartValueEl) chartValueEl.textContent = "$" + series[i][1].toLocaleString("en-US");
      if (chartMonthEl) chartMonthEl.textContent = series[i][0];
    }

    function indexFromClientX(clientX) {
      const rect = chartSvg.getBoundingClientRect();
      const svgX = ((clientX - rect.left) / rect.width) * w;
      const ratio = (svgX - padL) / innerW;
      return Math.round(ratio * (series.length - 1));
    }

    chartSvg.addEventListener("pointerdown", (event) => {
      chartSvg.setPointerCapture(event.pointerId);
      setActive(indexFromClientX(event.clientX));
    });
    chartSvg.addEventListener("pointermove", (event) => {
      if (event.pointerType === "mouse" || chartSvg.hasPointerCapture(event.pointerId)) {
        setActive(indexFromClientX(event.clientX));
      }
    });
    chartSvg.addEventListener("keydown", (event) => {
      const targets = {
        ArrowLeft: active - 1,
        ArrowRight: active + 1,
        ArrowDown: active - 1,
        ArrowUp: active + 1,
        Home: 0,
        End: lastIdx,
      };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      setActive(targets[event.key]);
    });
    setActive(lastIdx);
  }

  buildChart();

  const facts = {
    growth: {
      value: "63.4%",
      status: "Verified two ways",
      tone: "blue",
      desc: "Revenue growth from the first half of 2025 to the first half of 2026.",
      aLabel: "pandas",
      aVal: "0.634344",
      aCode: "(h2.sum() - h1.sum()) / h1.sum()",
      bLabel: "DuckDB SQL",
      bVal: "0.634344",
      bCode:
        "SELECT\n  (SUM(revenue) FILTER (WHERE ym >= '2026-01')\n - SUM(revenue) FILTER (WHERE ym <= '2025-06'))\n / SUM(revenue) FILTER (WHERE ym <= '2025-06')\nFROM cleaned_sales;",
      source: "period_growth_pct",
      match: "Exact agreement (Δ = 0.0000)",
    },
    first_half: {
      value: "$29,938",
      status: "Verified two ways",
      tone: "blue",
      desc: "Total revenue across the first six months (2025-01 through 2025-06, 198 rows).",
      aLabel: "pandas",
      aVal: "29938.00",
      aCode: "df.loc[df['ym'].between('2025-01', '2025-06'), 'revenue'].sum()",
      bLabel: "DuckDB SQL",
      bVal: "29938.00",
      bCode: "SELECT SUM(revenue)\nFROM cleaned_sales\nWHERE ym BETWEEN '2025-01' AND '2025-06';",
      source: "h1_2025_revenue",
      match: "Exact agreement (Δ = 0.00)",
    },
    second_half: {
      value: "$48,929",
      status: "Verified two ways",
      tone: "blue",
      desc: "Total revenue across the comparable 2026 window (2026-01 through 2026-06, 204 rows).",
      aLabel: "pandas",
      aVal: "48929.00",
      aCode: "df.loc[df['ym'].between('2026-01', '2026-06'), 'revenue'].sum()",
      bLabel: "DuckDB SQL",
      bVal: "48929.00",
      bCode: "SELECT SUM(revenue)\nFROM cleaned_sales\nWHERE ym BETWEEN '2026-01' AND '2026-06';",
      source: "h1_2026_revenue",
      match: "Exact agreement (Δ = 0.00)",
    },
    total: {
      value: "$115,286",
      status: "Verified two ways",
      tone: "blue",
      desc: "Sum of all cleaned non-null revenue cells across 18 months (599 valid rows, 1 empty).",
      aLabel: "pandas",
      aVal: "115286.00",
      aCode: "df['revenue'].sum(skipna=True)",
      bLabel: "DuckDB SQL",
      bVal: "115286.00",
      bCode: "SELECT SUM(revenue) FROM cleaned_sales;",
      source: "total_revenue",
      match: "Exact agreement (Δ = 0.00)",
    },
    r2: {
      value: "83.0%",
      status: "Verified two ways",
      tone: "blue",
      desc: "Coefficient of determination (R²) for the monthly linear revenue trend over 18 months.",
      aLabel: "scipy / pandas",
      aVal: "0.8296",
      aCode: "linregress(month_idx, monthly_rev).rvalue ** 2",
      bLabel: "DuckDB SQL",
      bVal: "0.8296",
      bCode: "SELECT REGR_R2(monthly_rev, month_idx)\nFROM monthly_totals;",
      source: "trend_r_squared",
      match: "Exact agreement (Δ = 0.0000)",
    },
    date_decision: {
      value: "2026-05-02",
      status: "Assumed · Not confirmed",
      tone: "red",
      desc: 'In "Order date", 05/02/2026 could be May 2 or Feb 5. Parsed month-first under assume_defaults=true.',
      aLabel: "Cleaning change",
      aVal: "row 4",
      aCode: "Order date: '05/02/2026' -> '2026-05-02'",
      bLabel: "Question skipped",
      bVal: "Unconfirmed",
      bCode:
        'In "Order date", is 05/02/2026 day first or month first?\nOmit assume_defaults to answer interactively.',
      source: "date_order_ambiguous",
      match: "Flagged in red in report",
    },
  };

  const factButtons = document.querySelectorAll("[data-fact]");
  const receiptEls = {
    status: document.getElementById("receipt-status"),
    value: document.getElementById("receipt-value"),
    desc: document.getElementById("receipt-desc"),
    aLabel: document.getElementById("receipt-a-label"),
    aVal: document.getElementById("receipt-a-val"),
    aCode: document.getElementById("receipt-a-code"),
    bLabel: document.getElementById("receipt-b-label"),
    bVal: document.getElementById("receipt-b-val"),
    bCode: document.getElementById("receipt-b-code"),
    source: document.getElementById("receipt-source"),
    match: document.getElementById("receipt-match"),
  };

  function showFact(key) {
    const f = facts[key];
    if (!f || !receiptEls.status) return;
    factButtons.forEach(function (btn) {
      btn.setAttribute("aria-pressed", btn.getAttribute("data-fact") === key ? "true" : "false");
    });
    receiptEls.status.textContent = f.status;
    receiptEls.status.setAttribute("data-tone", f.tone);
    receiptEls.value.textContent = f.value;
    receiptEls.desc.textContent = f.desc;
    receiptEls.aLabel.textContent = f.aLabel;
    receiptEls.aVal.textContent = f.aVal;
    receiptEls.aCode.textContent = f.aCode;
    receiptEls.bLabel.textContent = f.bLabel;
    receiptEls.bVal.textContent = f.bVal;
    receiptEls.bCode.textContent = f.bCode;
    receiptEls.source.textContent = f.source;
    receiptEls.match.textContent = f.match;
  }

  factButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      showFact(btn.getAttribute("data-fact"));
    });
  });

  /* ---- Secret Leaks: Filterable Redacted Triage --------------------------------------- */
  const secrets = [
    {
      rule: "AWS Access Key ID",
      preview: "AKIA...X6",
      file: "src/config.py:1",
      state: "active",
      stateLabel: "Active in HEAD",
      tag: "High · Active in HEAD",
      tone: "red",
      entropy: "H = 4.21",
      source: "workspace",
      loc: "src/config.py:1 · commit 98c7f07c94 (present in HEAD)",
      advice: "Deactivate and delete this IAM access key in AWS, then issue a replacement.",
    },
    {
      rule: "Database URL with Credentials",
      preview: "postgresql://***:***@db.internal:5432",
      file: "src/config.py:2",
      state: "active",
      stateLabel: "Active in HEAD",
      tag: "High · Active in HEAD",
      tone: "red",
      entropy: "H = 3.94",
      source: "workspace",
      loc: "src/config.py:2 · commit 98c7f07c94 (present in HEAD)",
      advice:
        "Rotate the database credentials immediately and inject the connection string via env vars.",
    },
    {
      rule: "npm Access Token",
      preview: "npm_...cD",
      file: ".npmrc:1",
      state: "active",
      stateLabel: "Active in HEAD",
      tag: "High · Active in HEAD",
      tone: "red",
      entropy: "H = 5.06",
      source: "workspace",
      loc: ".npmrc:1 · commit 457221887f (present in HEAD)",
      advice: "Revoke this access token in npm Access Tokens and generate a replacement.",
    },
    {
      rule: "GitHub Token",
      preview: "ghp_...De",
      file: "src/deploy.py:1",
      state: "history",
      stateLabel: "History only",
      tag: "High · History only",
      tone: "blue",
      entropy: "H = 5.10",
      source: "git_history",
      loc: "src/deploy.py:1 · added in commit 98c7f07c94, removed before HEAD",
      advice:
        "Revoke this token in GitHub Settings → Developer settings and rewrite git history if the repo is shared.",
    },
  ];

  const secretListEl = document.getElementById("secret-list");
  const slFilterTabs = document.querySelectorAll("[data-sl-filter]");
  const slEls = {
    tag: document.getElementById("sl-tag"),
    entropy: document.getElementById("sl-entropy"),
    preview: document.getElementById("sl-preview"),
    title: document.getElementById("sl-title"),
    source: document.getElementById("sl-source"),
    loc: document.getElementById("sl-loc"),
    advice: document.getElementById("sl-advice"),
  };

  function selectSecret(item) {
    if (!slEls.tag) return;
    slEls.tag.textContent = item.tag;
    slEls.tag.setAttribute("data-tone", item.tone);
    slEls.entropy.textContent = item.entropy;
    slEls.preview.textContent = item.preview;
    slEls.title.textContent = item.rule + " in " + item.file;
    slEls.source.textContent = item.source;
    slEls.loc.textContent = item.loc;
    slEls.advice.textContent = item.advice;
  }

  function renderSecrets(filter) {
    if (!secretListEl) return;
    const list =
      filter === "all"
        ? secrets
        : secrets.filter(function (s) {
            return s.state === filter;
          });
    secretListEl.innerHTML = "";

    list.forEach(function (item, idx) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sl-row";
      btn.setAttribute("aria-pressed", idx === 0 ? "true" : "false");

      const sev = document.createElement("span");
      sev.className = "sl-sev";
      sev.setAttribute("data-state", item.state);
      sev.textContent = "high";

      const prev = document.createElement("span");
      prev.className = "sl-preview";
      prev.textContent = item.preview;

      const info = document.createElement("span");
      info.className = "sl-info";
      const rule = document.createElement("span");
      rule.className = "sl-rule";
      rule.textContent = item.rule;
      const file = document.createElement("span");
      file.className = "sl-file";
      file.textContent = item.file;
      info.appendChild(rule);
      info.appendChild(file);

      const st = document.createElement("span");
      st.className = "sl-state";
      st.textContent = item.stateLabel;

      btn.appendChild(sev);
      btn.appendChild(prev);
      btn.appendChild(info);
      btn.appendChild(st);

      btn.addEventListener("click", function () {
        secretListEl.querySelectorAll(".sl-row").forEach(function (r) {
          r.setAttribute("aria-pressed", r === btn ? "true" : "false");
        });
        selectSecret(item);
      });

      secretListEl.appendChild(btn);
    });

    if (list[0]) selectSecret(list[0]);
  }

  slFilterTabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      const filter = tab.getAttribute("data-sl-filter");
      slFilterTabs.forEach(function (t) {
        t.setAttribute("aria-pressed", t === tab ? "true" : "false");
      });
      renderSecrets(filter);
    });
  });

  renderSecrets("all");

  /* ---- AI Code Detector: Animated Precision Ruler & Quotes ---------------------------- */
  function buildRulerTicks() {
    const svg = document.getElementById("detector-ruler");
    if (!svg) return;
    const ns = "http://www.w3.org/2000/svg";
    function el(tag, attrs) {
      const node = document.createElementNS(ns, tag);
      for (const k in attrs) node.setAttribute(k, String(attrs[k]));
      return node;
    }

    const w = 640;
    const baseY = 36;
    svg.appendChild(
      el("line", {
        x1: 0,
        x2: w,
        y1: baseY,
        y2: baseY,
        stroke: "var(--hairline-strong)",
        "stroke-width": 1.2,
      })
    );

    for (let i = 0; i <= 50; i++) {
      const x = (i / 50) * w;
      const major = i % 5 === 0;
      const end = i === 0 || i === 50;
      const top = end ? 10 : major ? 22 : 29;
      svg.appendChild(
        el("line", {
          x1: x,
          x2: x,
          y1: top,
          y2: baseY,
          stroke: major ? "var(--hairline-strong)" : "var(--hairline)",
          "stroke-width": 1,
        })
      );
    }
  }

  buildRulerTicks();

  const detectorScopes = {
    repo: {
      scoreText: "0.62",
      bandHtml: "plausibly between <code>0.47</code> and <code>0.77</code>",
      needle: 62,
      low: 47,
      high: 77,
      tone: "red",
      tag: "Estimate · Not proof",
      weight: "range 0.47 – 0.77",
      title: "Repository summary",
      desc: "Clean human code can look machine-made, and edited AI code can look human. Use the estimate to start a conversation, never as proof.",
      reason:
        "The model only cites line numbers. margin copies every quoted line verbatim from disk so evidence cannot be invented.",
      rows: [
        {
          ln: 41,
          note: "src/router.py",
          tone: "red",
          src: "def resolve_route(path: str, method: str) -> Route:",
        },
        {
          ln: 42,
          note: "boilerplate doc",
          tone: "red",
          src: '    """Resolve a route given a path and HTTP method."""',
        },
        {
          ln: 112,
          note: "src/parser.py",
          tone: "blue",
          src: "# RFC 2616 fold: older proxies split header values with CRLF + SP",
        },
        { ln: 114, note: "terse idiom", tone: "blue", src: "    k, v = headers[-1]" },
        {
          ln: 1,
          note: "metadata only",
          tone: "",
          src: "CLAUDE.md · reported separately, excluded from score",
        },
      ],
    },
    router: {
      scoreText: "0.81",
      bandHtml: "file signal between <code>0.68</code> and <code>0.91</code>",
      needle: 81,
      low: 68,
      high: 91,
      tone: "red",
      tag: "AI-leaning file",
      weight: "+0.18 weight",
      title: "src/router.py",
      desc: "Consecutive handlers share identical docstring templates and uniform error-wrapping patterns.",
      reason:
        "Restates parameter names verbatim in prose docstrings and wraps single dictionary lookups in identical try/except blocks.",
      rows: [
        {
          ln: 41,
          note: "boilerplate doc",
          tone: "red",
          src: "def resolve_route(path: str, method: str) -> Route:",
        },
        {
          ln: 42,
          note: "restates sig",
          tone: "red",
          src: '    """Resolve a route given a path and HTTP method."""',
        },
        { ln: 43, note: "", tone: "", src: "    normalized = path.rstrip('/') or '/'" },
        { ln: 44, note: "uniform wrap", tone: "red", src: "    try:" },
        { ln: 45, note: "", tone: "", src: "        return TABLE[(method, normalized)]" },
        { ln: 46, note: "", tone: "", src: "    except KeyError as exc:" },
        {
          ln: 47,
          note: "",
          tone: "",
          src: '        raise RouteNotFoundError(f"No route for {method} {path}") from exc',
        },
      ],
    },
    parser: {
      scoreText: "0.24",
      bandHtml: "file signal between <code>0.14</code> and <code>0.36</code>",
      needle: 24,
      low: 14,
      high: 36,
      tone: "blue",
      tag: "Human-leaning file",
      weight: "-0.14 weight",
      title: "src/parser.py",
      desc: "Signals cut both ways. margin shows evidence against AI assistance alongside evidence for it.",
      reason:
        "Terse domain-specific edge case referencing RFC 2616 header folding with compact stateful mutation.",
      rows: [
        {
          ln: 112,
          note: "domain quirk",
          tone: "blue",
          src: "# RFC 2616 fold: older proxies split header values with CRLF + SP",
        },
        { ln: 113, note: "", tone: "", src: "if raw.startswith((b' ', b'\\t')) and headers:" },
        { ln: 114, note: "terse idiom", tone: "blue", src: "    k, v = headers[-1]" },
        { ln: 115, note: "", tone: "", src: "    headers[-1] = (k, v + b' ' + raw.strip())" },
        { ln: 116, note: "", tone: "", src: "    continue" },
      ],
    },
    metadata: {
      scoreText: "0.00",
      bandHtml: "metadata is <code>reported, never scored</code>",
      needle: null,
      low: 0,
      high: 0,
      tone: "blue",
      tag: "Reported, not scored",
      weight: "0.00 (excluded)",
      title: "CLAUDE.md",
      desc: "Tool config files and co-author trailers prove a tool was present, not how much code it wrote — so they never inflate the estimate.",
      reason: "Detected CLAUDE.md at repository root and 2 commits carrying a Claude co-author trailer.",
      rows: [
        {
          ln: 1,
          note: "metadata file",
          tone: "blue",
          src: "CLAUDE.md  (configuration / instructions file for Claude Code)",
        },
        { ln: 2, note: "commit trailer", tone: "blue", src: "bff4096a83  Co-Authored-By: Claude" },
        {
          ln: 3,
          note: "policy",
          tone: "",
          src: "Status: surfaced in report, score weight fixed at 0.00",
        },
      ],
    },
  };

  const detTabs = document.querySelectorAll("[data-det-file]");
  const detCodeEl = document.getElementById("detector-code");
  const detEls = {
    score: document.getElementById("det-score"),
    band: document.getElementById("det-band"),
    rulerBand: document.getElementById("ruler-band"),
    rulerNeedle: document.getElementById("ruler-needle"),
    tag: document.getElementById("det-file-tag"),
    weight: document.getElementById("det-file-weight"),
    title: document.getElementById("det-file-title"),
    desc: document.getElementById("det-file-desc"),
    reason: document.getElementById("det-file-reason"),
  };

  function renderDetector(key) {
    const item = detectorScopes[key];
    if (!item || !detCodeEl) return;

    detTabs.forEach(function (t) {
      t.setAttribute("aria-pressed", t.getAttribute("data-det-file") === key ? "true" : "false");
    });

    detEls.score.textContent = item.scoreText;
    detEls.band.innerHTML = item.bandHtml;

    if (item.needle === null) {
      detEls.rulerNeedle.style.opacity = "0";
      detEls.rulerBand.style.opacity = "0";
    } else {
      detEls.rulerNeedle.style.opacity = "1";
      detEls.rulerBand.style.opacity = "1";
      detEls.rulerNeedle.style.left = item.needle + "%";
      detEls.rulerBand.style.left = item.low + "%";
      detEls.rulerBand.style.width = item.high - item.low + "%";
      detEls.rulerBand.setAttribute("data-tone", item.tone);
    }

    detCodeEl.innerHTML = "";
    item.rows.forEach(function (r) {
      const row = document.createElement("div");
      row.className = "code-line";
      if (r.tone) row.setAttribute("data-tone", r.tone);

      const note = document.createElement("span");
      note.className = "cl-note";
      note.textContent = r.note;

      const num = document.createElement("span");
      num.className = "cl-num";
      num.textContent = String(r.ln);

      const src = document.createElement("span");
      src.className = "cl-src";
      src.textContent = r.src;

      row.appendChild(note);
      row.appendChild(num);
      row.appendChild(src);
      detCodeEl.appendChild(row);
    });

    detEls.tag.textContent = item.tag;
    detEls.tag.setAttribute("data-tone", item.tone);
    detEls.weight.textContent = item.weight;
    detEls.title.textContent = item.title;
    detEls.desc.textContent = item.desc;
    detEls.reason.textContent = item.reason;
  }

  detTabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      renderDetector(tab.getAttribute("data-det-file"));
    });
  });

  renderDetector("repo");

  /* ---- Commit Graph: Filterable Ink-Lane Tree ----------------------------------------- */
  const commits = [
    {
      sha: "6eb09b7",
      msg: "finished secret leaks, added fine print agent, and released 0.1.7",
      meta: "03 Dec 2026 · v0.1.7 · 43 files",
      lane: 0,
      flagged: false,
      tag: "Chapter 06",
      chapter: "Documents & PyPI",
      stats: "43 files · +5523 / -36",
      summary:
        "Added the Fine Print contract reviewer with margin-annotated UI and published Secret Leaks to PyPI.",
      files:
        "agents/fine_print/src/fine_print/agent.py\nui/src/results/fineprint/FinePrintResult.tsx\nagents/secret_leaks/src/secret_leaks/rules.py",
      note: "Lanes stay in ink; switch to 3D Graph in the app to orbit the full repository tree.",
    },
    {
      sha: "7d37898",
      msg: "added power bi project export to data storyteller",
      meta: "23 Nov 2026 · main · 8 files",
      lane: 0,
      flagged: false,
      tag: "Chapter 05",
      chapter: "Exports & publishing",
      stats: "8 files · +2520 / -16",
      summary:
        "Added Power BI project (.pbip) export to Data Storyteller alongside 1,041 lines of schema and layout tests.",
      files:
        "agents/data_storyteller/src/data_storyteller/pbip.py\nagents/data_storyteller/tests/test_pbip.py\nagents/data_storyteller/src/data_storyteller/report.py",
      note: "Lanes stay in ink; red only marks reverts and quick fixes.",
    },
    {
      sha: "385f080",
      msg: "fixed quiet gap notes on branches",
      meta: "19 Nov 2026 · fix · 2 files",
      lane: 1,
      flagged: true,
      tag: "Flagged · Quick fix",
      chapter: "Commit Graph polish",
      stats: "2 files · +38 / -14",
      summary:
        "Flagged in red as a targeted fix right after initial commit-graph release: corrected gap annotations along side branches.",
      files:
        "agents/commit_graph/src/commit_graph/layout.py\nagents/commit_graph/tests/test_commit_graph.py",
      note: "Red marks quick fixes and reverts — never branch colours.",
    },
    {
      sha: "788ed7e",
      msg: "added the commit graph agent",
      meta: "18 Nov 2026 · main · 16 files",
      lane: 0,
      flagged: false,
      tag: "Chapter 04",
      chapter: "Repository history",
      stats: "16 files · +1940 / -0",
      summary:
        "Introduced Commit Graph: parses git history into narrative chapters and draws a clean ink-lane SVG tree.",
      files:
        "agents/commit_graph/src/commit_graph/agent.py\nagents/commit_graph/src/commit_graph/poster.py\nui/src/results/history/HistoryResult.tsx",
      note: "Pairs with the ruled margin view and Three.js 3D tree in the web UI.",
    },
    {
      sha: "570fddf",
      msg: "fixed utf-8 stdout on windows",
      meta: "14 Nov 2026 · fix · 2 files",
      lane: 1,
      flagged: true,
      tag: "Flagged · Quick fix",
      chapter: "Cross-platform CLI",
      stats: "2 files · +98 / -2",
      summary:
        "Ensured UTF-8 report arrows and punctuation print cleanly on Windows terminals without cp1252 encoding errors.",
      files: "packages/cli/src/margin_cli/main.py\npackages/cli/tests/test_cli.py",
      note: "Reports always go to stdout; logs stay on stderr.",
    },
  ];

  const commitListEl = document.getElementById("commit-list");
  const cgFilterTabs = document.querySelectorAll("[data-cg-filter]");
  const cgEls = {
    tag: document.getElementById("cg-tag"),
    sha: document.getElementById("cg-sha"),
    summary: document.getElementById("cg-summary"),
    stats: document.getElementById("cg-stats"),
    files: document.getElementById("cg-files"),
    chapter: document.getElementById("cg-chapter"),
    note: document.getElementById("cg-note"),
  };

  function makeLaneSvg(lane, flagged, isFirst, isLast) {
    const cx = lane === 0 ? 16 : 34;
    const dotColor = flagged ? "var(--red)" : "var(--ink)";
    const branchPath =
      lane === 1
        ? '<path d="M16 0 C16 14 34 10 34 22 C34 34 16 30 16 44" fill="none" stroke="var(--hairline-strong)" stroke-width="1.5"/>'
        : "";
    return (
      '<svg width="48" height="44" viewBox="0 0 48 44" aria-hidden="true">' +
      '<line x1="16" y1="' +
      (isFirst ? 22 : 0) +
      '" x2="16" y2="' +
      (isLast ? 22 : 44) +
      '" stroke="var(--ink-3)" stroke-width="1.5"/>' +
      branchPath +
      '<circle cx="' +
      cx +
      '" cy="22" r="4.5" fill="' +
      dotColor +
      '"/>' +
      "</svg>"
    );
  }

  function selectCommit(c) {
    cgEls.tag.textContent = c.tag;
    cgEls.tag.setAttribute("data-tone", c.flagged ? "red" : "blue");
    cgEls.sha.textContent = c.sha;
    cgEls.summary.textContent = c.summary;
    cgEls.stats.textContent = c.stats;
    cgEls.files.textContent = c.files;
    cgEls.chapter.textContent = c.chapter;
    cgEls.note.textContent = c.note;
  }

  function renderCommits(filter) {
    if (!commitListEl) return;
    const list =
      filter === "flagged"
        ? commits.filter(function (c) {
            return c.flagged;
          })
        : commits;
    commitListEl.innerHTML = "";

    list.forEach(function (c, idx) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cg-row";
      btn.setAttribute("aria-pressed", idx === 0 ? "true" : "false");
      if (c.flagged) btn.setAttribute("data-flagged", "true");

      btn.innerHTML =
        makeLaneSvg(c.lane, c.flagged, idx === 0, idx === list.length - 1) +
        '<span class="cg-sha">' +
        c.sha +
        "</span>" +
        '<span><span class="cg-msg">' +
        c.msg +
        '</span><span class="cg-sub">' +
        c.meta +
        "</span></span>";

      btn.addEventListener("click", function () {
        commitListEl.querySelectorAll(".cg-row").forEach(function (r) {
          r.setAttribute("aria-pressed", r === btn ? "true" : "false");
        });
        selectCommit(c);
      });

      commitListEl.appendChild(btn);
    });

    if (list[0]) selectCommit(list[0]);
  }

  cgFilterTabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      const filter = tab.getAttribute("data-cg-filter");
      cgFilterTabs.forEach(function (t) {
        t.setAttribute("aria-pressed", t === tab ? "true" : "false");
      });
      renderCommits(filter);
    });
  });

  renderCommits("all");

  const screens = {
    "fine-print": [
      "fine-print",
      "Read a flagged clause alongside its explanation and a question to ask before signing.",
    ],
    storyteller: [
      "storyteller",
      "Check the two calculations behind each underlined number, then export the report.",
    ],
    "commit-graph": [
      "commit-graph",
      "Follow a branch through the 3D commit tree or replay the history of a repository.",
    ],
    secrets: [
      "secrets",
      "Compare redacted matches in the current files with secrets that only appear in older commits.",
    ],
    detector: ["detector", "Inspect the lines and patterns behind an estimate of AI assistance."],
    home: ["home", "Choose an installed agent on the home screen or jump to a recent run."],
  };
  const viewer = document.querySelector("#viewer");
  const fullImage = viewer.querySelector("img");
  const thumbnail = document.querySelector("#ui-screenshot");
  const views = [...document.querySelectorAll("[data-ui-tab]")];
  let activeView = views[0];

  function renderView(tab) {
    activeView = tab;
    const [stem, caption] = screens[tab.dataset.uiTab];
    const src = "./images/ui-" + stem + "-" + root.dataset.theme + ".webp";
    thumbnail.src = src;
    thumbnail.alt = tab.textContent + " in margin. " + caption;
    document.querySelector("#ui-caption").textContent = caption;
    if (viewer.open) {
      fullImage.src = src;
      fullImage.alt = thumbnail.alt;
      document.querySelector("#view-name").textContent = tab.textContent;
      viewer.querySelector(".pan").scrollTo(0, 0);
    }
  }
  bindTabs(document.querySelector("#interface .tabs"), renderView, document.querySelector("#preview"));
  for (const button of document.querySelectorAll(".enlarge, #zoom")) {
    button.addEventListener("click", () => {
      viewer.showModal();
      renderView(activeView);
    });
  }
  function stepView(delta) {
    const index = (views.indexOf(activeView) + delta + views.length) % views.length;
    views[index].click();
  }
  for (const step of viewer.querySelectorAll("[data-step]")) {
    step.addEventListener("click", () => stepView(Number(step.dataset.step)));
  }
  viewer.addEventListener("keydown", (event) => {
    if (event.target.closest(".pan")) return;
    if (event.key === "ArrowLeft") stepView(-1);
    if (event.key === "ArrowRight") stepView(1);
  });

  function setTheme(theme) {
    root.dataset.theme = theme;
    const next = theme === "light" ? "dark" : "light";
    themeButton.setAttribute("aria-label", "Switch to " + next + " theme");
    renderView(activeView);
  }
  setTheme(root.dataset.theme);
  themeButton.addEventListener("click", () => {
    setTheme(root.dataset.theme === "light" ? "dark" : "light");
    try {
      localStorage.setItem("margin-site-theme", root.dataset.theme);
    } catch {}
  });
  scheme.addEventListener("change", (event) => {
    try {
      if (localStorage.getItem("margin-site-theme")) return;
    } catch {}
    setTheme(event.matches ? "dark" : "light");
  });

  const runModes = {
    cli: {
      filename: "Terminal",
      code: `pip install margin-cli margin-fine-print margin-data-storyteller
margin list
margin run fine-print lease.pdf
margin run data-storyteller sales.csv --format json --out report.json`,
      note: "Replace lease.pdf and sales.csv with your own file paths. Reports go to stdout and logs go to stderr.",
    },
    web: {
      filename: "Local web server",
      code: `pip install margin-api margin-fine-print
margin-api`,
      note: "Open http://127.0.0.1:8000 for the app or http://127.0.0.1:8000/docs for the API.",
    },
    docker: {
      filename: "Docker Compose",
      code: `git clone https://github.com/Waddah0-0/margin.git
cd margin
docker compose up`,
      note: "Open http://localhost:8000. The project folder is mounted read-only at /workspace.",
    },
    python: {
      filename: "example.py",
      code: `import asyncio
from margin_core import run_agent

async def main():
    result = await run_agent("fine-print", {
        "document": "lease.pdf",
        "assume_defaults": True,
    })
    print(result.summary)

asyncio.run(main())`,
      note: "Install margin-fine-print with pip and replace lease.pdf with your document. This example accepts default answers.",
    },
    custom: {
      filename: "From a local clone of margin",
      code: `uv run python scripts/new_agent.py license-checker --name "License Checker" --description "Checks project licenses."
uv sync --all-packages
uv run python -m pytest agents/license_checker`,
      note: "The generator creates an agent, registers it in the workspace and adds tests. Run this once in a development checkout.",
    },
  };

  const rail = document.querySelector(".run-rail");
  rail.setAttribute("aria-orientation", "vertical");
  bindTabs(
    rail,
    (tab) => {
      const mode = runModes[tab.dataset.runTab];
      document.querySelector("#windows-install").hidden = Boolean(mode);
      document.querySelector("#run-script").hidden = !mode;
      if (!mode) return;
      document.querySelector("#custom-doc").hidden = tab.dataset.runTab !== "custom";
      document.querySelector("#run-filename").textContent = mode.filename;
      document.querySelector("#run-code").textContent = mode.code;
      document.querySelector("#run-note").textContent = mode.note;
      resetCopy(document.querySelector("#run-copy-btn"));
    },
    document.querySelector("#instructions")
  );
  for (const link of document.querySelectorAll("[data-terminal]")) {
    link.addEventListener("click", () => document.querySelector('[data-run-tab="cli"]').click());
  }

  /* ---- Latest Windows Installer Auto-Upgrade ------------------------------------------ */
  const winLinks = document.querySelectorAll("[data-windows-download]");
  const winMeta = document.querySelectorAll("[data-windows-meta]");
  if (winLinks.length && typeof window.fetch === "function") {
    fetch("https://api.github.com/repos/Waddah0-0/margin/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
    })
      .then(function (res) {
        return res.ok ? res.json() : null;
      })
      .then(function (release) {
        if (!release || !Array.isArray(release.assets)) return;
        const installer = release.assets.find(function (asset) {
          return (
            asset &&
            typeof asset.name === "string" &&
            /^margin-setup-.*\.exe$/i.test(asset.name) &&
            typeof asset.browser_download_url === "string" &&
            asset.browser_download_url.startsWith(
              "https://github.com/Waddah0-0/margin/releases/download/"
            )
          );
        });
        if (!installer) return;

        const tag = typeof release.tag_name === "string" ? release.tag_name : "";
        const sizeMb =
          typeof installer.size === "number" && installer.size > 0
            ? Math.round(installer.size / (1024 * 1024)) + " MB"
            : "";

        winLinks.forEach(function (link) {
          link.setAttribute("href", installer.browser_download_url);
          link.removeAttribute("target");
          link.setAttribute("download", installer.name);
          if (tag) {
            link.setAttribute("title", "Download " + installer.name + " (" + tag + ")");
          }
        });

        const parts = ["Windows x64"];
        if (tag) parts.push(tag);
        if (sizeMb) parts.push(sizeMb);
        const metaText = parts.join(" · ");

        winMeta.forEach(function (el) {
          el.textContent = metaText;
        });
      })
      .catch(function () {
        // Keep the default GitHub Releases link silently on network/rate-limit failure.
      });
  }
})();
