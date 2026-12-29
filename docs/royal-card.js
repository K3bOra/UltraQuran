/* Ultra Quran Royal Edition — Theme Manager & Luxury Ayah Share Card Generator (v86)
   Zero external dependencies. Pure HTML5 Canvas + CSS Custom Properties. */
(function () {
  "use strict";

  const THEME_KEY = "uq-theme";
  const THEMES = [
    { id: "royal",   label: "الملكي الفاحم",     bar: "#0b0e10", lightBar: false },
    { id: "emerald", label: "الزمرد الملكي",     bar: "#082423", lightBar: false },
    { id: "light",   label: "ورق المصحف النهاري", bar: "#efe5cf", lightBar: true  },
  ];

  let activeTheme;
  function currentTheme() {
    if (activeTheme) return activeTheme;
    const rootTheme = document.documentElement.dataset.theme;
    if (THEMES.some(t => t.id === rootTheme)) return rootTheme;
    try {
      const v = localStorage.getItem(THEME_KEY);
      if (THEMES.some(t => t.id === v)) return v;
    } catch {}
    return "royal";
  }

  function applyTheme(id, announce) {
    const t = THEMES.find(x => x.id === id) || THEMES[0];
    activeTheme = t.id;
    const root = document.documentElement;
    root.dataset.theme = t.id;
    root.style.colorScheme = t.lightBar ? "only light" : "dark";
    try { localStorage.setItem(THEME_KEY, t.id); } catch {}
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = t.bar;
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = t.lightBar ? "only light" : "dark";
    try {
      if (window.UltraQuranNative && typeof window.UltraQuranNative.setThemeColor === "function") {
        window.UltraQuranNative.setThemeColor(t.bar, !!t.lightBar);
      }
    } catch {}
    if (announce && typeof window.__uqToast === "function") {
      window.__uqToast("المظهر: " + t.label);
    }
    return t;
  }

  // A direct choice avoids accidental cycling; no reload or data clearing.
  function themeOptions() {
    return THEMES.map(t => {
      const selected = t.id === currentTheme();
      return `<button class="uq-theme-option" data-act="setTheme" data-theme="${t.id}" aria-pressed="${selected}">
        <span class="uq-theme-swatch" data-preview="${t.id}" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="uq-theme-title">${t.label}</span>
        <span class="uq-theme-check" aria-hidden="true">${selected ? "✓" : ""}</span>
      </button>`;
    }).join("");
  }

  /* ---------------- Luxury Canvas Share Card ---------------- */
  const CARD_THEMES = {
    royal: {
      name: "ملكي فاحم",
      bg1: "#181b1e", bg2: "#0b0e10", glow: "rgba(217,183,123,0.18)",
      frame: "#d9b77b", frameSoft: "rgba(217,183,123,0.34)",
      text: "#fff6e5", sub: "#e3c083", footer: "#b7ad9d",
    },
    emerald: {
      name: "زمرد ملكي",
      bg1: "#164d46", bg2: "#07201f", glow: "rgba(217,179,108,0.16)",
      frame: "#d9b36c", frameSoft: "rgba(217,179,108,0.36)",
      text: "#fbf5e6", sub: "#e5c37f", footer: "#a9c2b6",
    },
    parchment: {
      name: "ورق مذهّب",
      bg1: "#fbf4e3", bg2: "#eadcc0", glow: "rgba(184,137,58,0.12)",
      frame: "#a67c35", frameSoft: "rgba(166,124,53,0.35)",
      text: "#241d12", sub: "#8c6320", footer: "#6e5c3e",
    },
    ottoman: {
      name: "لازوردي عثماني",
      bg1: "#162d4e", bg2: "#071122", glow: "rgba(228,193,122,0.18)",
      frame: "#e4c17a", frameSoft: "rgba(228,193,122,0.34)",
      text: "#fdf6e7", sub: "#e8ca89", footer: "#9fb5cf",
    },
    velvet: {
      name: "ليلي مخملي",
      bg1: "#251933", bg2: "#0a0710", glow: "rgba(230,200,148,0.17)",
      frame: "#e6c894", frameSoft: "rgba(230,200,148,0.33)",
      text: "#fbf3e4", sub: "#ebd0a0", footer: "#b6a7c2",
    },
  };

  function wrapArabic(ctx, text, maxWidth) {
    const words = String(text || "").trim().split(/\s+/);
    const lines = [];
    let line = "";
    for (const w of words) {
      const test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawStarEmblem(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.6;
    const s = r * 1.38;
    ctx.strokeRect(-s / 2, -s / 2, s, s);
    ctx.rotate(Math.PI / 4);
    ctx.strokeRect(-s / 2, -s / 2, s, s);
    ctx.rotate(-Math.PI / 4);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function drawCorner(ctx, x, y, dx, dy, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + dy * 34);
    ctx.lineTo(x, y);
    ctx.lineTo(x + dx * 34, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + dx * 12, y + dy * 12, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  async function renderCardCanvas(opts) {
    const theme = CARD_THEMES[opts.style] || CARD_THEMES.royal;
    const story = opts.ratio === "story";
    const wide = opts.ratio === "wide";
    const W = wide ? 1920 : 1080;
    const H = story ? 1920 : 1080;

    if (document.fonts && document.fonts.ready) {
      try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]); } catch {}
    }

    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // 1. Background gradient
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.26, 60, W * 0.5, H * 0.5, H * 0.78);
    bg.addColorStop(0, theme.bg1);
    bg.addColorStop(1, theme.bg2);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 2. Soft golden ambient halo
    const halo = ctx.createRadialGradient(W * 0.5, H * 0.45, 20, W * 0.5, H * 0.45, W * 0.55);
    halo.addColorStop(0, theme.glow);
    halo.addColorStop(1, "transparent");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, W, H);

    // 2b. Subtle Islamic geometric lattice watermark
    ctx.save();
    ctx.strokeStyle = theme.frameSoft;
    ctx.globalAlpha = opts.style === "parchment" ? 0.16 : 0.11;
    ctx.lineWidth = 1;
    const step = 120;
    for (let gx = step / 2; gx < W; gx += step) {
      for (let gy = step / 2; gy < H; gy += step) {
        ctx.save();
        ctx.translate(gx, gy);
        ctx.strokeRect(-14, -14, 28, 28);
        ctx.rotate(Math.PI / 4);
        ctx.strokeRect(-14, -14, 28, 28);
        ctx.restore();
      }
    }
    ctx.restore();

    // 3. Double luxury border + Islamic corner accents
    const pad = 44;
    ctx.strokeStyle = theme.frame;
    ctx.lineWidth = 2.5;
    ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);
    ctx.strokeStyle = theme.frameSoft;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pad + 14, pad + 14, W - (pad + 14) * 2, H - (pad + 14) * 2);

    const cp = pad + 26;
    drawCorner(ctx, cp, cp, 1, 1, theme.frame);
    drawCorner(ctx, W - cp, cp, -1, 1, theme.frame);
    drawCorner(ctx, cp, H - cp, 1, -1, theme.frame);
    drawCorner(ctx, W - cp, H - cp, -1, -1, theme.frame);

    // 4. Top Emblem + Bismillah/Brand mark
    drawStarEmblem(ctx, W / 2, pad + 92, 26, theme.frame);

    // 5. Ayah text (auto-fit font size for long or short verses)
    const cleanText = String(opts.text || "").replace(/^\uFEFF/, "").trim();
    const raw = opts.quote ? cleanText : "﴿ " + cleanText + " ﴾";
    const maxW = W - 190;
    const maxTextH = H - 410;
    let fontSize = raw.length > 220 ? 40 : raw.length > 130 ? 48 : 56;
    let lines = [];
    let lineH = fontSize * 1.65;

    while (fontSize >= 16) {
      ctx.font = `400 ${fontSize}px "Amiri Quran", "Amiri", "Traditional Arabic", serif`;
      lines = wrapArabic(ctx, raw, maxW);
      lineH = fontSize * 1.65;
      if (lines.length * lineH <= maxTextH) break;
      fontSize -= 2;
    }

    ctx.direction = "rtl";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = theme.text;
    ctx.shadowColor = opts.style === "parchment" ? "transparent" : "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 14;

    const totalH = lines.length * lineH;
    const centerY = (210 + H - 235) / 2;
    let y = centerY - totalH / 2 + lineH / 2;
    for (const ln of lines) {
      ctx.fillText(ln, W / 2, y);
      y += lineH;
    }
    ctx.shadowBlur = 0;

    // 6. Ornamental divider + Surah & Ayah citation
    const citeY = Math.min(H - 185, centerY + totalH / 2 + 64);
    ctx.strokeStyle = theme.frameSoft;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(W / 2 - 140, citeY - 30);
    ctx.lineTo(W / 2 + 140, citeY - 30);
    ctx.stroke();

    ctx.fillStyle = theme.sub;
    ctx.font = '700 32px "Cairo", "Segoe UI", Tahoma, sans-serif';
    ctx.fillText(opts.cite || "", W / 2, citeY + 6, W - 170);

    // 7. Footer branding
    ctx.fillStyle = theme.footer;
    ctx.font = '600 24px "Cairo", "Segoe UI", Tahoma, sans-serif';
    ctx.fillText("ألترا قرآن  ·  Ultra Quran", W / 2, H - pad - 44);

    return canvas;
  }

  function openCardModal(opts) {
    const old = document.getElementById("royal-card-dialog");
    if (old) old.remove();

    const state = {
      text: opts.text || "", quote: !!opts.quote,
      cite: opts.cite || "",
      linkHash: opts.linkHash || "",
      linkTitle: opts.linkTitle || "ألترا قرآن",
      style: currentTheme() === "emerald" ? "emerald" : currentTheme() === "light" ? "parchment" : "royal",
      ratio: "square",
      canvas: null, ticket: 0,
    };

    const dlg = document.createElement("dialog");
    dlg.id = "royal-card-dialog";
    dlg.className = "personal-dialog rcard-dlg";
    dlg.innerHTML = `
      <div class="rcard-head">
        <h2>${state.quote ? "بطاقة نصّ فخمة" : "بطاقة آية فخمة"}</h2>
        <button type="button" class="btn-icon" data-rc="close" aria-label="إغلاق">✕</button>
      </div>
      <div class="rcard-stage"><img id="rc-preview" alt="معاينة البطاقة"></div>
      <div class="rcard-pills" role="group" aria-label="لون البطاقة">
        <button type="button" class="chip" data-rc-style="royal" aria-pressed="${state.style === "royal"}">ملكي فاحم</button>
        <button type="button" class="chip" data-rc-style="emerald" aria-pressed="${state.style === "emerald"}">زمرد ملكي</button>
        <button type="button" class="chip" data-rc-style="parchment" aria-pressed="${state.style === "parchment"}">ورق مذهّب</button>
        <button type="button" class="chip" data-rc-style="ottoman" aria-pressed="${state.style === "ottoman"}">لازوردي عثماني</button>
        <button type="button" class="chip" data-rc-style="velvet" aria-pressed="${state.style === "velvet"}">ليلي مخملي</button>
      </div>
      <div class="rcard-pills" role="group" aria-label="مقاس البطاقة">
        <button type="button" class="chip" data-rc-ratio="square" aria-pressed="true">مربع (بوست)</button>
        <button type="button" class="chip" data-rc-ratio="story" aria-pressed="false">ستوري 9:16</button>
        <button type="button" class="chip" data-rc-ratio="wide" aria-pressed="false">أفقي 16:9</button>
      </div>
      <div class="btn-row rcard-actions">
        <button type="button" class="btn" data-rc="share">مشاركة الصورة</button>
        <button type="button" class="btn ghost" data-rc="save">حفظ PNG</button>
        ${state.linkHash ? '<button type="button" class="btn ghost" data-rc="link">نسخ الرابط</button>' : ""}
      </div>`;

    document.body.append(dlg);
    dlg.addEventListener("close", () => dlg.remove(), { once: true });

    async function redraw() {
      const ticket = ++state.ticket;
      const options = { ...state };
      dlg.querySelectorAll("[data-rc=save],[data-rc=share]").forEach(b=>b.disabled=true);
      try {
        const c = await renderCardCanvas(options);
        if (ticket !== state.ticket || !dlg.isConnected) return;
        state.canvas = c;
      const img = dlg.querySelector("#rc-preview");
      if (img) img.src = c.toDataURL("image/png");
      } catch { window.__uqToast?.("تعذر تجهيز البطاقة، جرّب مقاساً آخر"); }
      finally { if(ticket===state.ticket)dlg.querySelectorAll("[data-rc=save],[data-rc=share]").forEach(b=>b.disabled=!state.canvas); }
    }

    function canvasToBlob(c) {
      return new Promise((resolve) => c.toBlob((b) => resolve(b), "image/png"));
    }

    function downloadBlob(blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "UltraQuran-Ayah.png";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      if (typeof window.__uqToast === "function") window.__uqToast("تم تجهيز تنزيل البطاقة");
    }

    dlg.addEventListener("click", async (e) => {
      const st = e.target.closest("[data-rc-style]");
      if (st) {
        state.style = st.dataset.rcStyle;
        dlg.querySelectorAll("[data-rc-style]").forEach((b) => b.setAttribute("aria-pressed", String(b === st)));
        redraw();
        return;
      }
      const rt = e.target.closest("[data-rc-ratio]");
      if (rt) {
        state.ratio = rt.dataset.rcRatio;
        dlg.querySelectorAll("[data-rc-ratio]").forEach((b) => b.setAttribute("aria-pressed", String(b === rt)));
        redraw();
        return;
      }
      const act = e.target.closest("[data-rc]")?.dataset.rc;
      if (!act) return;
      if (act === "close") { dlg.close(); return; }
      if (act === "link" && typeof opts.onLink === "function") {
        dlg.close();
        opts.onLink();
        return;
      }
      if (!state.canvas) await redraw();
      if (!state.canvas) return;
      const blob = await canvasToBlob(state.canvas);
      if (!blob) return;
      if(window.UltraQuranNative && typeof window.UltraQuranNative.royalCardSupported === "function") {
        const png=state.canvas.toDataURL("image/png").split(",")[1];
        try { if(window.prompt("uq-card:"+act,png)==="ok")return; } catch {}
      }
      if (act === "save") {
        downloadBlob(blob);
        return;
      }
      if (act === "share") {
        try {
          const file = new File([blob], "UltraQuran-Ayah.png", { type: "image/png" });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ title: state.linkTitle, text: state.cite, files: [file] });
            return;
          }
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
        downloadBlob(blob);
      }
    });

    dlg.showModal();
    redraw();
  }

  // Apply saved theme immediately on script load
  applyTheme(currentTheme(), false);

  window.UQ_ROYAL = {
    applyTheme,
    themeOptions,
    currentTheme,
    openCardModal,
  };
})();
