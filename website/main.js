// Qubit website: shader background, OS-aware download links from the latest
// GitHub release, screenshot tabs, mobile menu and scroll reveals.
(() => {
  "use strict";
  const REPO = "charanbalaji2005/Qubit";
  const RELEASES = `https://github.com/${REPO}/releases/latest`;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ------------------------------------------------------------------ */
  /* Shader: concentric light rings (WebGL1, no dependencies)            */
  /* ------------------------------------------------------------------ */
  const VERT = "attribute vec2 position; void main() { gl_Position = vec4(position, 0.0, 1.0); }";
  const FRAG = `
    precision highp float;
    uniform vec2 resolution;
    uniform float time;
    void main(void) {
      vec2 uv = (gl_FragCoord.xy * 2.0 - resolution.xy) / min(resolution.x, resolution.y);
      float t = time * 0.05;
      float lineWidth = 0.002;
      vec3 color = vec3(0.0);
      for (int j = 0; j < 3; j++) {
        for (int i = 0; i < 5; i++) {
          color[j] += lineWidth * float(i * i) / abs(fract(t - 0.01 * float(j) + float(i) * 0.01) * 5.0 - length(uv) + mod(uv.x + uv.y, 0.2));
        }
      }
      gl_FragColor = vec4(color[0], color[1], color[2], 1.0);
    }`;

  function startShader(canvas) {
    const gl = canvas.getContext("webgl", { antialias: true, alpha: false, powerPreference: "low-power" });
    if (!gl) return; // CSS gradient fallback stays visible
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(prog, "position");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    const uRes = gl.getUniformLocation(prog, "resolution");
    const uTime = gl.getUniformLocation(prog, "time");

    let time = 1;
    let visible = true;
    let raf = 0;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(uRes, w, h);
    };
    const frame = () => {
      raf = 0;
      if (!visible || document.hidden) return;
      time += 0.05;
      gl.uniform1f(uTime, time);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (!reduceMotion) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    resize();
    new ResizeObserver(() => {
      resize();
      kick();
    }).observe(canvas);
    new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) kick();
    }).observe(canvas);
    document.addEventListener("visibilitychange", kick);
    if (reduceMotion) time = 40; // one still frame with visible rings
    kick();
  }
  document.querySelectorAll("canvas.shader").forEach(startShader);

  /* ------------------------------------------------------------------ */
  /* OS detection                                                        */
  /* ------------------------------------------------------------------ */
  const ua = navigator.userAgent;
  const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
  const os = /Win/i.test(plat) || /Windows/i.test(ua) ? "windows"
    : /Mac/i.test(plat) || /Macintosh/i.test(ua) ? (/iPhone|iPad/i.test(ua) ? null : "mac")
    : /Android|iPhone|iPad/i.test(ua) ? null
    : /Linux|X11|CrOS/i.test(plat + ua) ? "linux" : null;
  const arm = /arm|aarch64/i.test(plat + ua);

  const ICONS = {
    windows: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 5.1 10.4 4v7.1H3V5.1Zm0 13.8 7.4 1.1v-7H3v5.9Zm8.3 1.2L21 21.5v-8.4h-9.7v7Zm0-16.2v7.2H21V2.5l-9.7 1.4Z"/></svg>',
    mac: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.2 0 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.5.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.6-1-2.6-4.1ZM13.9 5c.7-.8 1.1-1.9 1-3-1 0-2.1.7-2.8 1.5-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.6 2.8-1.4Z"/></svg>',
    linux: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2c-2.2 0-3.4 1.9-3.4 4.4 0 1.4.3 2.3-.5 3.6-.9 1.5-2.9 3.9-2.9 6.6 0 .5.1 1 .3 1.4-.6.4-1.5.6-1.5 1.4 0 1.2 2 1 3 1.6.9.6 1.6 1 2.5 1 1 0 1.6-.6 2.5-.6s1.4.6 2.5.6c.9 0 1.6-.4 2.5-1 1-.6 3-.4 3-1.6 0-.8-.9-1-1.5-1.4.2-.4.3-.9.3-1.4 0-2.7-2-5.1-2.9-6.6-.8-1.3-.5-2.2-.5-3.6C15.4 3.9 14.2 2 12 2Z"/></svg>',
  };
  const NAMES = { windows: "Windows", mac: "macOS", linux: "Linux" };
  // The asset the hero button points at for each OS.
  const HERO_ASSET = { windows: arm ? "win-arm-exe" : "win-x64-exe", mac: "mac-arm-dmg", linux: arm ? "linux-arm-appimage" : "linux-x64-appimage" };

  const heroBtn = document.getElementById("hero-download");
  if (os) {
    heroBtn.querySelector("[data-os-icon]").innerHTML = ICONS[os];
    heroBtn.querySelector("[data-hero-label]").textContent = `Download for ${NAMES[os]}`;
    document.querySelector(`.dl[data-platform="${os}"]`)?.classList.add("current");
  }

  /* ------------------------------------------------------------------ */
  /* Download links from the latest release                              */
  /* ------------------------------------------------------------------ */
  const PATTERNS = {
    "win-x64-exe": /_x64-setup\.exe$/i,
    "win-x64-msi": /_x64_[\w-]+\.msi$/i,
    "win-arm-exe": /_arm64-setup\.exe$/i,
    "win-arm-msi": /_arm64_[\w-]+\.msi$/i,
    "mac-arm-dmg": /_aarch64\.dmg$/i,
    "mac-x64-dmg": /_x64\.dmg$/i,
    "linux-x64-appimage": /_amd64\.AppImage$/i,
    "linux-x64-deb": /_amd64\.deb$/i,
    "linux-x64-rpm": /\.x86_64\.rpm$/i,
    "linux-arm-appimage": /_aarch64\.AppImage$/i,
    "linux-arm-deb": /_arm64\.deb$/i,
    "linux-arm-rpm": /\.aarch64\.rpm$/i,
    checksums: /^SHA256SUMS/i,
  };
  const mb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  function apply(release) {
    const assets = (release && release.assets) || [];
    const find = (key) => assets.find((a) => PATTERNS[key].test(a.name));
    document.querySelectorAll("[data-asset]").forEach((el) => {
      const key = el.dataset.asset;
      const a = find(key);
      if (a) {
        el.href = a.browser_download_url;
        el.classList.remove("missing");
        el.title = a.name;
        if (key !== "checksums" && !el.querySelector(".dl-size")) {
          const s = document.createElement("span");
          s.className = "dl-size";
          s.textContent = mb(a.size);
          el.append(s);
        }
      } else {
        el.href = release && release.html_url ? release.html_url : RELEASES;
        el.classList.add("missing");
        el.title = "Not attached to the latest release yet. Opens the release page.";
      }
    });
    if (os) {
      const a = find(HERO_ASSET[os]);
      if (a) heroBtn.href = a.browser_download_url;
    }
    if (release && release.tag_name) {
      document.querySelectorAll("[data-version]").forEach((el) => (el.textContent = release.tag_name));
      const date = release.published_at ? new Date(release.published_at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
      const line = document.querySelector("[data-release-line]");
      if (line) {
        line.textContent = "";
        line.append(`Latest version: `);
        const link = document.createElement("a");
        link.href = release.html_url;
        link.rel = "noopener";
        link.textContent = release.tag_name;
        line.append(link, date ? `, released ${date}.` : ".");
      }
    }
  }

  const CACHE_KEY = "qubit.release.v1";
  try {
    const cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || "null");
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) apply(cached.release);
  } catch (_) { /* ignore */ }
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((release) => {
      const slim = { tag_name: release.tag_name, html_url: release.html_url, published_at: release.published_at, assets: (release.assets || []).map((a) => ({ name: a.name, size: a.size, browser_download_url: a.browser_download_url })) };
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), release: slim })); } catch (_) { /* ignore */ }
      apply(slim);
    })
    .catch(() => { /* links already point at the releases page */ });

  /* ------------------------------------------------------------------ */
  /* Screenshot tabs                                                     */
  /* ------------------------------------------------------------------ */
  const shotImg = document.getElementById("shot-img");
  const tabs = [...document.querySelectorAll(".tabs [role=tab]")];
  const select = (btn) => {
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t === btn)));
    tabs.forEach((t) => (t.tabIndex = t === btn ? 0 : -1));
    const name = btn.dataset.shot;
    shotImg.classList.add("fading");
    const next = new Image();
    next.srcset = `assets/shots/${name}@1x.webp 1440w, assets/shots/${name}.webp 2880w`;
    next.sizes = shotImg.sizes;
    next.src = `assets/shots/${name}.webp`;
    const swap = () => {
      shotImg.srcset = next.srcset;
      shotImg.src = next.src;
      shotImg.alt = btn.dataset.alt;
      shotImg.classList.remove("fading");
    };
    next.decode ? next.decode().then(swap, swap) : (next.onload = swap);
  };
  tabs.forEach((btn, i) => {
    btn.tabIndex = i === 0 ? 0 : -1;
    btn.addEventListener("click", () => select(btn));
    btn.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const n = tabs[(i + d + tabs.length) % tabs.length];
      n.focus();
      select(n);
    });
  });

  /* ------------------------------------------------------------------ */
  /* Navbar, mobile menu, card glow, reveals                             */
  /* ------------------------------------------------------------------ */
  const nav = document.querySelector(".nav");
  const onScroll = () => nav.classList.toggle("scrolled", scrollY > 10);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const menuBtn = document.querySelector(".menu-btn");
  const menu = document.getElementById("mobile-menu");
  const setMenu = (open) => {
    menuBtn.setAttribute("aria-expanded", String(open));
    menuBtn.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    menu.hidden = !open;
  };
  menuBtn.addEventListener("click", () => setMenu(menu.hidden));
  menu.addEventListener("click", (e) => e.target.closest("a") && setMenu(false));

  document.querySelectorAll(".card").forEach((card) => {
    card.addEventListener("pointermove", (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - r.left}px`);
      card.style.setProperty("--my", `${e.clientY - r.top}px`);
    });
  });

  const heroWindow = document.querySelector(".hero-shot .window");
  if (reduceMotion || !("IntersectionObserver" in window)) {
    heroWindow.classList.add("in");
    return;
  }
  const targets = document.querySelectorAll(".section-head, .card, .dl, .stats-in, .faq, .cta-box, .tabs, #shot-view");
  targets.forEach((el) => el.classList.add("reveal"));
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add("in");
      io.unobserve(e.target);
    });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
  targets.forEach((el) => io.observe(el));
  const heroIo = new IntersectionObserver(([e]) => {
    if (e.intersectionRatio > 0.15) {
      heroWindow.classList.add("in");
      heroIo.disconnect();
    }
  }, { threshold: [0, 0.15, 0.3] });
  heroIo.observe(heroWindow);
})();
