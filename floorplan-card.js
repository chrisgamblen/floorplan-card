/* floorplan-card: a display-only SVG floor plan for Home Assistant (https://github.com/chrisgamblen/floorplan-card).
 * Vector walls, per-room masked lighting (light never leaks through walls), openings that change colour when open,
 * motion pulses, and a room popup per room (custom:floorplan-room-card). The version is FP_VERSION below.
 */
const FP_VERSION = "1.7.0";
const FP_RM = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
const FP_GLIDE = { duration: 200, easing: "cubic-bezier(.2,.7,.3,1)" }; // the standard glide for size changes
const FP_PLANS = new Map(); // plan URL -> JSON text, checked with the server once per app session
const FP_VELUX = "M99,-68 L92,-70 L-21,-73 L-25,-67 L-91,94 L-32,95 L26,93 L36,75ZM-80,78 L-59,27 L-54,23 L39,25 L19,73 L14,79 L-78,80ZM93,-65 L33,72 L24,89 L-82,92 L-85,90 L-84,86 L-79,83 L-6,83 L19,81 L43,27 L50,23 L89,-63 L92,-66ZM102,-97 L69,-100 L-37,-104 L-41,-99 L-118,88 L-115,94 L-105,102 L-96,105 L30,102 L33,100 L115,-79ZM109,-77 L30,97 L-55,100 L-98,99 L-23,-83 L-16,-85 L102,-79ZM-35,-96 L-27,-86 L-28,-81 L-103,99 L-112,91 L-112,84 L-38,-95ZM-31,-99 L-23,-100 L99,-94 L107,-83 L-20,-88 L-25,-91Z";
const FP_WARM = [255, 183, 110];
const FP_TYPE = { point: 0.6, zone: 0.5, washer: 0.85, strip: 0.9 };
const FP_OPEN = new Set(["on", "open", "opening", "detected", "unlocked"]);
const FP_RAINBOW = [[255, 60, 60], [255, 160, 40], [250, 230, 60], [80, 230, 110], [60, 200, 255], [90, 110, 255], [200, 80, 255], [255, 60, 60]];
const fpRainbowStops = (op = 1) => FP_RAINBOW.map((c, i) => `<stop offset="${(i / (FP_RAINBOW.length - 1)).toFixed(3)}" stop-color="rgb(${c})" stop-opacity="${op}"/>`).join("");
// WLED effect families we can imitate (effect name from the light's `effect` attribute)
const fpEffect = (name) => /rainbow|colorloop|pride|palette/i.test(name || "") ? "rainbow" : null;
let FP_SEQ = 0;

const fpRgb = (c) => `rgb(${c.map((v) => Math.round(v)).join(",")})`;
const fpPts = (a) => a.map((p) => p.join(",")).join(" ");
const fpAng = (n) => (Math.atan2(n[1], n[0]) * 180) / Math.PI;
const fpLvl = (st) => (st && st.on ? Math.pow(st.bri, 0.7) : 0);

function fpKelvin(k) {
  const t = k / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  return [r, g, b].map((v) => Math.max(0, Math.min(255, v)));
}

// Slider drag guard (design standard): a slider's value changes only when its dot is grabbed and dragged sideways.
// A tap on the bar, or a scroll that crosses it, does nothing. The native input stays for keyboards and screen readers,
// but takes no pointer events; its parent catches them and drives it, firing the usual pointerdown / input / change / pointerup.
function fpGuard(r) {
  const host = r.parentElement; if (!host || host._fpGuard) return; host._fpGuard = 1;
  host.style.touchAction = "pan-y";
  let g = null;
  const fire = (el, t) => el.dispatchEvent(new Event(t, { bubbles: t === "input" || t === "change" }));
  host.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    for (const el of host.querySelectorAll("input[type=range]")) {
      const b = el.getBoundingClientRect(); if (e.clientY < b.top - 6 || e.clientY > b.bottom + 6 || e.clientX < b.left - 12 || e.clientX > b.right + 12) continue;
      const min = +el.min || 0, max = el.max === "" ? 100 : +el.max, tw = el.closest(".mvol") ? 14 : 10, span = Math.max(1, b.width - tw);
      const tx = b.left + tw / 2 + (span * (+el.value - min)) / (max - min || 1);
      if (Math.abs(e.clientX - tx) > 22) return; // not on the dot: ignore
      e.stopPropagation();
      g = { el, x0: e.clientX, y0: e.clientY, v0: +el.value, min, max, span, step: +el.step || 1, drag: false, id: e.pointerId };
      return;
    }
  });
  host.addEventListener("pointermove", (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.drag) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { g = null; return; } // a scroll
      if (Math.abs(dx) < 4) return;
      g.drag = true; try { host.setPointerCapture(e.pointerId); } catch (_) {}
      fire(g.el, "pointerdown");
    }
    const v = Math.min(g.max, Math.max(g.min, Math.round((g.v0 + (dx / g.span) * (g.max - g.min)) / g.step) * g.step));
    if (+g.el.value !== v) { g.el.value = v; fire(g.el, "input"); }
  });
  const end = (e) => {
    if (!g || e.pointerId !== g.id) return;
    const d = g; g = null;
    if (d.drag) { fire(d.el, "change"); fire(d.el, "pointerup"); }
  };
  host.addEventListener("pointerup", end); host.addEventListener("pointercancel", end);
  // a tap that lands on the bar still fires a click on the host: keep it from reaching row taps
  host.addEventListener("click", (e) => { if (e.target === host) e.stopPropagation(); });
}

class FloorplanCard extends HTMLElement {
  setConfig(config) {
    if (!config.plan) throw new Error("floorplan-card: 'plan' (URL of the plan JSON) is required");
    this._config = { glow: 0.5, tilt: false, header: true, show_spotlights: false, spotlight_glow: 0.2, ...config };
    this._uid = `fp${++FP_SEQ}`;
    this._plan = null;
    this._built = false;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._watch = null; this._lastOv = null; this._lastW = null;
    if (this._robotEl) { this._robotEl.remove(); this._robotEl = null; }
    this._loadPlan();
  }

  set hass(hass) {
    const old = this._hass;
    this._hass = hass;
    if (this._robotEl) this._robotEl.hass = hass; // it follows its own entities
    this._pYotoHass(hass);
    // warm the popup graphs' history in the background: 2.5 s after load, then at most every 10 min while this card is on screen
    this._prefetch();
    if (!this._built) return;
    // HA pushes a new hass object on every state change in the house: only redraw when one of ours changed
    const ids = this._watch || (this._watch = this._watched());
    if (old && old.themes?.darkMode === hass.themes?.darkMode && ids.every((id) => old.states[id] === hass.states[id])) return;
    this._schedule();
  }
  _prefetch() {
    if (!this._rooms || !this._hass || this.hasAttribute("fp-paused") || Date.now() - (this._preAt || 0) < FP_HFRESH) return;
    const first = !this._preAt; this._preAt = Date.now();
    setTimeout(() => this._hass && fpPrefetchHist(this._hass, this._rooms), first ? 2500 : 0);
  }
  _watched() {
    const C = this._config, s = new Set();
    (C.fixtures || []).forEach((f) => this._ents(f).forEach((e) => s.add(e)));
    (C.sensors || []).forEach((x) => s.add(x.entity));
    (C.cameras || []).forEach((x) => s.add(x.entity));
    Object.values(C.rooms || {}).forEach((r) => { r.temperature && s.add(r.temperature); r.humidity && s.add(r.humidity); });
    ((this._plan && this._plan.furniture) || []).forEach((b) => b.entity && s.add(b.entity));
    Object.values(C.rooms || {}).forEach((r) => r.co2 && s.add(r.co2));
    const pr = this._pRoom && this._pCfg(this._pRoom); if (pr) this._pEnts(pr).forEach((e) => s.add(e));
    return [...s];
  }

  getCardSize() { return 8; }

  connectedCallback() {
    if (!this._ro) {
      this._ro = new ResizeObserver(() => this._built && this._relayout());
    }
    this._ro.observe(this);
    // off screen (scrolled away, another view, under a room popup): stop every animation so the phone isn't redrawing what nobody sees
    if (!this._io && window.IntersectionObserver) this._io = new IntersectionObserver((es) => { this._seen = es[es.length - 1].isIntersecting; this._animState(); });
    this._io && this._io.observe(this);
    if (!this._onPop) { this._onPop = () => this._animState(); window.addEventListener("fp-popup", this._onPop); }
  }
  disconnectedCallback() { this._ro && this._ro.disconnect(); this._io && this._io.disconnect(); this._onPop && window.removeEventListener("fp-popup", this._onPop); this._onPop = null; }
  _animState() {
    if (!this._built) return;
    const run = this._seen !== false && !FP_POP_OPEN.n;
    this.toggleAttribute("fp-paused", !run);
    const sv = this._$("svg"); if (!sv || !sv.pauseAnimations) return;
    // WLED effects are drawn as a still rainbow by default (moving it redraws the whole plan every frame); strip_animation: true moves it
    run && this._anyFx && this._config.strip_animation === true ? sv.unpauseAnimations() : sv.pauseAnimations();
  }

  // Plan JSON: drawn at once from the copy kept in this browser (memory, then localStorage, so it survives the app being closed),
  // then checked against the server once per app session. A new ?v= is a new address, so it always loads fresh.
  async _loadPlan() {
    const url = this._config.plan, key = "fp-plan:" + url;
    let txt = FP_PLANS.get(url);
    if (txt == null) try { txt = localStorage.getItem(key); } catch (e) { txt = null; }
    if (txt) try { this._usePlan(txt); } catch (e) { txt = null; }
    if (FP_PLANS.has(url)) return;
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) throw new Error(res.status);
      const t = await res.text();
      JSON.parse(t);
      FP_PLANS.set(url, t);
      try {
        const base = "fp-plan:" + url.split("?")[0];
        for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k !== key && k && k.split("?")[0] === base) localStorage.removeItem(k); }
        localStorage.setItem(key, t);
      } catch (e) { /* storage full or blocked: the memory copy still works */ }
      if (this._config.plan === url && t !== this._planTxt) this._usePlan(t);
    } catch (e) {
      if (this._built) return; // the kept copy is on screen: keep it
      this.shadowRoot.innerHTML = `<ha-card><div style="padding:16px">floorplan-card: could not load ${url}</div></ha-card>`;
    }
  }
  _usePlan(txt) {
    this._plan = JSON.parse(txt); this._planTxt = txt;
    this._watch = null; this._lastW = null;
    this._build();
    if (this._hass) this._schedule();
  }

  // ---------- state helpers ----------
  _st(id) { return id && this._hass ? this._hass.states[id] : undefined; }
  _light(id, kelvin) { // kelvin: colour to assume when the light reports none (plain dimmers)
    const s = this._st(id);
    if (!s) return { on: false, bri: 0, rgb: FP_WARM, na: true };
    if (s.state === "unavailable" || s.state === "unknown") return { on: false, bri: 0, rgb: FP_WARM, na: true };
    const a = s.attributes || {};
    let rgb = kelvin ? fpKelvin(kelvin) : FP_WARM;
    if (Array.isArray(a.rgb_color) && a.color_mode !== "color_temp") rgb = a.rgb_color;
    else if (a.color_temp_kelvin) rgb = fpKelvin(a.color_temp_kelvin);
    else if (Array.isArray(a.rgb_color)) rgb = a.rgb_color;
    const bri = a.brightness != null ? Math.max(0.05, a.brightness / 255) : 1;
    return { on: s.state === "on", bri, rgb };
  }
  _fx(f) { // effective state of a fixture (channels mix into one colour)
    if (!f.channels) return this._light(f.entity, f.kelvin);
    const on = f.channels.map((c) => ({ c, s: this._light(c.entity) })).filter((x) => x.s.on);
    if (!on.length) return { on: false, bri: 0, rgb: FP_WARM, na: f.channels.every((c) => this._light(c.entity).na) };
    const sum = [0, 0, 0];
    on.forEach(({ c, s }) => c.color.forEach((v, i) => (sum[i] += v * s.bri)));
    const mx = Math.max(...sum) || 1;
    return { on: true, bri: Math.max(...on.map((x) => x.s.bri)), rgb: sum.map((v) => (v / mx) * 255) };
  }
  _ents(f) { return [f.entity, f.up, f.down, ...(f.channels || []).map((c) => c.entity), ...(f.bulbs || [])].filter(Boolean); }
  _isOpen(id) { const s = this._st(id); return !!s && FP_OPEN.has(String(s.state).toLowerCase()); }
  _num(id) { const s = this._st(id); const v = s ? parseFloat(s.state) : NaN; return isNaN(v) ? null : v; }
  _dark() { return this._hass && this._hass.themes ? !!this._hass.themes.darkMode : true; }

  // ---------- build ----------
  _build() {
    const P = this._plan, C = this._config, u = this._uid;
    this._rooms = P.rooms.map((r) => ({ ...r, ...(C.rooms && C.rooms[r.id]) }));
    this._prefetch();
    // a fixture whose room is not in the plan cannot be drawn: skip it (and say so) instead of breaking the card
    const ids = new Set(P.rooms.map((r) => r.id));
    this._fixtures = (C.fixtures || []).map((f, i) => ({ ...f, _id: `${u}-f${i}` })).filter((f) => {
      if (ids.has(f.room)) return true;
      console.warn(`floorplan-card: fixture "${f.name || f.entity || f.up}" names room "${f.room}", which is not in the plan; skipped`);
      return false;
    });
    const W = P.w, H = P.h; this._vb = null;
    let defs = `<filter id="${u}-feather" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="5"/></filter>
      <filter id="${u}-bw" x="-200%" y="-50%" width="500%" height="200%"><feGaussianBlur stdDeviation="3"/></filter>
      <filter id="${u}-b6" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
      <filter id="${u}-b9" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="9"/></filter>
      <filter id="${u}-b14" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="14"/></filter>
      <filter id="${u}-b24" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="24"/></filter>
      <linearGradient id="${u}-stair" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="var(--fp-wall)" stop-opacity="0"/><stop offset="1" stop-color="var(--fp-wall)" stop-opacity=".95"/></linearGradient>
      <path id="${u}-wallp" d="${P.walls}" fill-rule="evenodd"/>`;
    let floors = "", lights = "";
    for (const r of this._rooms) {
      // plan room `glow`: a larger polygon for the light mask (outside areas whose light may spill past the drawn floor, never into the building)
      defs += `<mask id="${u}-m-${r.id}" maskUnits="userSpaceOnUse" x="${-W}" y="${-H}" width="${3 * W}" height="${3 * H}"><polygon points="${fpPts(r.glow || r.pts)}" fill="#fff" filter="url(#${u}-feather)"/></mask>`;
      floors += `<polygon class="floor" points="${fpPts(r.pts)}"/>`;
      let inner = `<polygon id="${u}-amb-${r.id}" class="lf" points="${fpPts(r.pts)}" opacity="0"/>`;
      for (const f of this._fixtures.filter((f) => f.room === r.id)) { inner += this._fxLight(f); defs += this._fxDefs(f); }
      lights += `<g mask="url(#${u}-m-${r.id})">${inner}</g>`;
    }
    const furn = (P.furniture || []).map((b, i) => b.pts && b.holes
      ? `<path class="furn" id="${u}-furn${i}" fill-rule="evenodd" stroke-linejoin="round" d="${[b.pts, ...b.holes].map((r) => "M" + r.map((p) => p.join(",")).join(" L") + "Z").join(" ")}"/>`
      : b.pts
      ? `<polygon class="furn" id="${u}-furn${i}" points="${fpPts(b.pts)}" stroke-linejoin="round"/>`
      : b.color   // a small coloured accent (e.g. a small badge), quiet but not furniture-grey
      ? `<rect id="${u}-furn${i}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${b.rx ?? 3}" style="fill:${b.color};opacity:.55"/>`
      : `<rect class="furn${b.outline ? " line" : ""}" id="${u}-furn${i}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${b.rx ?? 3}"/>`).join("");
    const shade = (P.stairShade || []).map((s) => `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="url(#${u}-stair)"/>`).join("");
    const dashes = (P.dashes || []).map(([a, b, c, d]) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" class="dash"/>`).join("");
    const treads = (P.treads || []).map(([a, b, c, d]) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}" class="tread"/>`).join("");
    let side = ""; for (let k = 1; k <= 7; k++) side += `<use href="#${u}-wallp" class="wside" transform="translate(0,${-k * 2})"/>`;

    this.shadowRoot.innerHTML = `<style>${this._css()}</style>
      <ha-card>
        ${C.header ? `<div class="head"><div class="title">${C.title || ""}</div><div class="chips" id="chips"></div></div>` : ""}
        <div class="wrap" id="wrap">
          <div class="scene" id="scene"><svg id="svg" viewBox="0 0 ${W} ${H}">
            <defs>${defs}</defs>
            <g>${floors}</g>${furn}
            <g class="lights" id="lights">${lights}</g>
            ${shade}${treads}${dashes}
            <g id="wflat"><use href="#${u}-wallp" class="walls"/></g>
            <g id="wtall" style="display:none">${side}<use href="#${u}-wallp" class="walls" transform="translate(0,-16)"/></g>
          </svg></div>
          <svg class="overlay tvl" id="tvl"></svg>
          <svg class="overlay lp" id="ovl"></svg>
          <div class="overlay fpmot" id="mot"></div>
          <svg class="overlay" id="ov"></svg>
        </div>
        <div class="pnl" id="pnl" hidden></div>
      </ha-card>`;
    this._$ = (id) => this.shadowRoot.getElementById(id);
    this._fixtures.filter((f) => f.type === "strip").forEach((f) => { const g = this._$(`${f._id}-gs`); g.setAttribute("x2", "0"); g.setAttribute("y2", "1"); });
    this._built = true;
    this._relayout();
    this._robot();
  }
  // `robot: vacuum.x` (or a list of roborock-card options): the Roborock card as a bar along the bottom, with its robot drawn on this plan.
  // It is kept across builds. It draws in its own layers, which follow this plan's size by themselves.
  _robot() {
    const c = this._config.robot; if (!c) return;
    if (!customElements.get("roborock-card")) { customElements.whenDefined("roborock-card").then(() => this._built && this._robot()); return; }
    let el = this._robotEl;
    if (!el) {
      el = this._robotEl = document.createElement("roborock-card"); el.setAttribute("inside", "");
      el.setConfig({ show_rooms: true, ...(typeof c === "string" ? { entity: c } : c), type: "custom:roborock-card", plan: this._config.plan });
    }
    if (this._hass) el.hass = this._hass;
    this.shadowRoot.querySelector("ha-card").append(el);
    if (!this._config.tilt && el.onFloorplan) el.onFloorplan(this.shadowRoot, this._plan);
  }

  _fxDefs(f) {
    const id = f._id;
    if (f.type === "point") return `<radialGradient id="${id}-g"><stop offset="0" stop-opacity="1"/><stop offset=".3" stop-opacity=".55"/><stop offset=".65" stop-opacity=".16"/><stop offset="1" stop-opacity="0"/></radialGradient>`;
    if (f.type === "zone" && this._spots(f)) return `<radialGradient id="${id}-g"><stop offset="0" stop-opacity=".9"/><stop offset=".3" stop-opacity=".5"/><stop offset=".7" stop-opacity=".12"/><stop offset="1" stop-opacity="0"/></radialGradient>`;
    if (f.type === "zone") return `<radialGradient id="${id}-g"><stop offset="0" stop-opacity=".75"/><stop offset=".45" stop-opacity=".55"/><stop offset=".8" stop-opacity=".14"/><stop offset="1" stop-opacity="0"/></radialGradient>`;
    if (f.type === "washer") return `<linearGradient id="${id}-g" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-opacity=".95"/><stop offset=".55" stop-opacity=".35"/><stop offset="1" stop-opacity="0"/></linearGradient>`;
    if (f.type === "strip") return `<linearGradient id="${id}-gs" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-opacity=".9"/><stop offset=".4" stop-opacity=".35"/><stop offset="1" stop-opacity="0"/></linearGradient><linearGradient id="${id}-rb" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${Math.hypot(f.to[0] - f.at[0], f.to[1] - f.at[1])}" y2="0" spreadMethod="repeat">${fpRainbowStops()}<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="${Math.hypot(f.to[0] - f.at[0], f.to[1] - f.at[1])} 0" dur="6s" repeatCount="indefinite"/></linearGradient><linearGradient id="${id}-rf" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".4" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="${id}-rm" maskUnits="userSpaceOnUse" x="-60" y="-60" width="${Math.hypot(f.to[0] - f.at[0], f.to[1] - f.at[1]) + 120}" height="260"><rect x="-18" y="-6" width="${Math.hypot(f.to[0] - f.at[0], f.to[1] - f.at[1]) + 36}" height="150" fill="url(#${id}-rf)"/></mask>`;
    return "";
  }

  // every shape is drawn in a local frame: x = into the room (normal), y = along the wall
  _fxLight(f) {
    const u = this._uid, id = f._id, [x, y] = f.at;
    if (f.type === "point" && f.cast === false) return "";
    if (f.type === "point") return `<circle id="${id}" class="lf" cx="${x}" cy="${y}" r="${(f.radius || 70) * 2}" fill="url(#${id}-g)" opacity="0"/>`;
    if (f.type === "zone" && this._spots(f)) {
      const r = f.spot_radius || 70;
      return `<g id="${id}" class="lf" opacity="0">${f.spots.map(([sx, sy]) => `<circle cx="${sx}" cy="${sy}" r="${r}" fill="url(#${id}-g)"/>`).join("")}</g>`;
    }
    if (f.type === "zone") { const [rx, ry] = f.radius || [100, 100]; return `<ellipse id="${id}" class="lf" cx="${x}" cy="${y}" rx="${rx * 1.3}" ry="${ry * 1.3}" fill="url(#${id}-g)" opacity="0"/>`; }
    if (f.type === "washer") {
      const t = `translate(${x},${y}) rotate(${fpAng(f.normal || [1, 0])})`;
      return `<g id="${id}-U" class="lf" opacity="0" transform="${t}">
          <ellipse cx="22" cy="0" rx="30" ry="80" filter="url(#${u}-b14)" data-c="1" opacity=".35"/>
          <ellipse cx="3" cy="0" rx="5" ry="62" filter="url(#${u}-bw)" data-c="1"/>
          <ellipse cx="2" cy="0" rx="2" ry="40" fill="#fff" opacity=".55" filter="url(#${u}-bw)"/></g>
        <g id="${id}-D" class="lf" opacity="0" transform="${t}">
          <path d="M0,-8 L92,-46 Q122,0 92,46 L0,8 Z" fill="url(#${id}-g)" filter="url(#${u}-b9)"/></g>`;
    }
    if (f.type === "strip") {
      const [x2, y2] = f.to, n = f.normal || [0, -1];
      const L = Math.hypot(x2 - x, y2 - y), a = (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI;
      const sgn = Math.sign((x2 - x) * n[1] - (y2 - y) * n[0]) || 1;
      return `<g id="${id}" class="lf" opacity="0" transform="translate(${x},${y}) rotate(${a}) scale(1,${sgn})">
          <g id="${id}-n"><rect x="-18" y="-6" width="${L + 36}" height="150" fill="url(#${id}-gs)" filter="url(#${u}-b24)"/>
          <line x1="0" y1="2" x2="${L}" y2="2" stroke-width="18" stroke-linecap="round" filter="url(#${u}-b14)" data-s="1" opacity=".7"/>
          <line x1="2" y1="1" x2="${L - 2}" y2="1" stroke-width="3" stroke-linecap="round" filter="url(#${u}-b6)" data-s="1"/></g>
          <g id="${id}-fx" style="opacity:0"><g filter="url(#${u}-b24)"><g mask="url(#${id}-rm)"><rect x="-18" y="-6" width="${L + 36}" height="150" fill="url(#${id}-rb)"/></g></g>
          <line x1="0" y1="2" x2="${L}" y2="2" stroke-width="18" stroke-linecap="round" filter="url(#${u}-b14)" stroke="url(#${id}-rb)" opacity=".7"/>
          <line x1="2" y1="1" x2="${L - 2}" y2="1" stroke-width="3" stroke-linecap="round" filter="url(#${u}-b6)" stroke="url(#${id}-rb)"/></g></g>`;
    }
    return "";
  }

  // ---------- layout + projection ----------
  _relayout() {
    const P = this._plan, C = this._config;
    const wrap = this._$("wrap"), [vx, vy, vw, vh] = this._view();
    // max_height (px): a tall plan (a rotated one) shrinks to fit and sits centred
    const avail = Math.max(120, (wrap.parentElement && wrap.parentElement.clientWidth ? wrap.parentElement.clientWidth - 20 : 0) || this.clientWidth || 380);
    // max_aspect: height cap as a multiple of the available width (1.423 = the ground floor card's shape, so cards side by side end level)
    let cap = Infinity;
    if (C.max_height) cap = Math.min(cap, +C.max_height);
    if (C.max_aspect) cap = Math.min(cap, +C.max_aspect * avail);
    const Wc = cap < Infinity ? Math.max(120, Math.min(avail, Math.floor((cap * vw) / vh))) : avail;
    wrap.style.width = Wc < avail ? Wc + "px" : ""; wrap.style.margin = Wc < avail ? "6px auto 0" : "";
    if (Wc === this._lastW && avail === this._lastA && this._lastTilt === C.tilt) return; // only width changes matter
    this._lastW = Wc; this._lastA = avail; this._lastTilt = C.tilt;
    const K = Wc / vw, H0 = vh * K, ox = Wc / 2, oy = H0 / 2;
    const svg = this._$("svg"), scene = this._$("scene");
    svg.setAttribute("width", Wc); svg.setAttribute("height", H0); svg.setAttribute("viewBox", `${vx} ${vy} ${vw} ${vh}`);
    this._$("wflat").style.display = C.tilt ? "none" : "";
    this._$("wtall").style.display = C.tilt ? "" : "none";
    let PH;
    if (!C.tilt) {
      scene.style.transform = "none"; this._proj = ([x, y]) => [(x - vx) * K, (y - vy) * K]; PH = H0;
    } else {
      const A = C.tilt_angle || 34, Pp = Wc * 2.4;
      const M = new DOMMatrix(`perspective(${Pp}px) rotateX(${A}deg)`);
      const q = ([x, y]) => { const r = M.transformPoint(new DOMPoint((x - vx) * K - ox, (y - vy) * K - oy, 0, 1)); return [r.x / r.w, r.y / r.w]; };
      const cs = [[vx, vy - 20], [vx + vw, vy - 20], [vx, vy + vh], [vx + vw, vy + vh]].map(q);
      const xs = cs.map((c) => c[0]), ys = cs.map((c) => c[1]);
      const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
      const s = Math.min(1, Wc / (maxx - minx));
      const tx = -(ox + s * minx) + (Wc - s * (maxx - minx)) / 2, ty = -(oy + s * miny) + 8;
      scene.style.transform = `translate(${tx}px,${ty}px) scale(${s}) perspective(${Pp}px) rotateX(${A}deg)`;
      this._proj = (p) => { const r = q(p); return [ox + tx + s * r[0], oy + ty + s * r[1]]; };
      PH = s * (maxy - miny) + 16;
    }
    this._$("wrap").style.height = PH + 4 + "px";
    for (const id of ["tvl", "ovl", "ov"]) { const e = this._$(id); e.setAttribute("width", Wc); e.setAttribute("height", PH + 4); e.setAttribute("viewBox", `0 0 ${Wc} ${PH + 4}`); }
    const mo = this._$("mot"); mo.style.width = Wc + "px"; mo.style.height = PH + 4 + "px"; this._lastMot = null; this._lastLp = null; this._ovW = Wc; this._ovH = PH + 4;
    this._lastTv = null;
    const ov = this._$("ov");
    ov.setAttribute("width", Wc); ov.setAttribute("height", PH + 4); ov.setAttribute("viewBox", `0 0 ${Wc} ${PH + 4}`);
    // text and icon size (v1.6.4): one fixed size, so every card on every dashboard matches (it used to grow with the card's width)
    this._gs = 1;
    this._lastOv = null;
    this._render();
  }

  // the part of the plan to show: plan.view, or the walls' bounds plus a small margin (crop: false shows the whole plan)
  _view() {
    const P = this._plan;
    if (Array.isArray(P.view)) return P.view;
    if (this._config.crop === false) return [0, 0, P.w, P.h];
    if (!this._vb) {
      const n = (P.walls || "").match(/-?\d+(\.\d+)?/g)?.map(Number) || [];
      const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1), pad = this._config.crop_margin ?? 8;
      // doors that swing outwards: keep the open leaf inside the card
      for (const d of this._config.sensors || []) {
        if (!(d.kind === "door" && d.hinge && d.seg)) continue;
        const [a, b] = d.hinge === "end" ? [d.seg[1], d.seg[0]] : d.seg, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const sw = d.swing || [0, -1], k = Math.hypot(sw[0], sw[1]) || 1;
        xs.push(a[0] + (sw[0] / k) * L); ys.push(a[1] + (sw[1] / k) * L);
      }
      this._vb = xs.length ? [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad] : [0, 0, P.w, P.h];
    }
    return this._vb;
  }

  _schedule() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = null; this._render(); });
  }

  _render() {
    if (!this._hass || !this._built) return;
    this._paint(); this._overlay(); this._chips();
    if (this._pRoom) this._pRender();
  }

  // ---------- light layer ----------
  _paint() {
    let anyFx = false;
    const dark = this._dark(), G = (this._config.glow ?? 0.5) * (dark ? 1 : 1.15);
    this._$("lights").style.mixBlendMode = dark ? "screen" : "multiply";
    const stops = (el, c) => el && el.querySelectorAll("stop").forEach((s) => s.setAttribute("stop-color", c));
    for (const f of this._fixtures) {
      const id = f._id;
      if (f.type === "point" && f.cast === false) continue;
      if (f.type === "point" || f.type === "zone") {
        const st = this._light(f.entity, f.kelvin);
        stops(this._$(`${id}-g`), fpRgb(st.rgb));
        this._$(id).style.opacity = this._spots(f)
          ? Math.min(1, fpLvl(st) * (this._config.spotlight_glow ?? 0.2) * 2.5 * (dark ? 1 : 1.15))
          : Math.min(1, this._lvl(f, st) * G * FP_TYPE[f.type] * (f.boost ?? (f.type === "point" ? this._config.boost : null) ?? 1));
      } else if (f.type === "washer") {
        const uS = f.up ? this._light(f.up) : null, dS = f.down ? this._light(f.down) : null;
        const U = this._$(`${id}-U`), D = this._$(`${id}-D`);
        if (uS) { U.querySelectorAll("[data-c]").forEach((e) => e.setAttribute("fill", fpRgb(uS.rgb))); U.style.opacity = this._lvl(f, uS) * G * FP_TYPE.washer; } else U.style.opacity = 0;
        if (dS) { stops(this._$(`${id}-g`), fpRgb(dS.rgb)); D.style.opacity = this._lvl(f, dS) * G * FP_TYPE.washer * (f.up === f.down ? 0.7 : 1); } else D.style.opacity = 0;
      } else if (f.type === "strip") {
        const st = this._fx(f), c = fpRgb(st.rgb), g = this._$(id), fx = st.on && this._stripFx(f);
        stops(this._$(`${id}-gs`), c);
        g.querySelectorAll("[data-s]").forEach((e) => e.setAttribute("stroke", c));
        // strips glow at a fixed level whenever they're on (night-light WLEDs sit at ~2%); `dimming: true` / card `strip_dimming: true` follows brightness
        const dim = f.dimming ?? this._config.strip_dimming ?? false;
        g.style.opacity = (dim ? fpLvl(st) : st.on ? 1 : 0) * G * FP_TYPE.strip;
        this._$(`${id}-n`).style.opacity = fx ? 0 : 1;
        this._$(`${id}-fx`).style.opacity = fx ? 1 : 0;
        if (fx) { anyFx = true; this._$(`${id}-rb`).querySelector("animateTransform").setAttribute("dur", `${this._fxDur(f)}s`); }
      }
    }
    // the rainbow gradients are SMIL animations in the plan SVG: while one runs, the whole plan (every blurred light) is
    // re-drawn each frame. They ran even with every strip off, which is what made the phone sluggish. Paused unless needed.
    this._anyFx = anyFx; this._animState();
    for (const r of this._rooms) {
      const ls = this._roomEnts(r.id).map((e) => this._light(e)).filter((s) => !s.na);
      const on = ls.filter((s) => s.on);
      const share = ls.length ? on.reduce((a, s) => a + s.bri, 0) / ls.length : 0;
      const c = on.length ? on.map((s) => s.rgb).reduce((a, b) => a.map((v, i) => v + b[i] / on.length), [0, 0, 0]) : FP_WARM;
      const p = this._$(`${this._uid}-amb-${r.id}`);
      p.setAttribute("fill", fpRgb(c)); p.style.opacity = this._config.ambient && on.length && dark ? (0.03 + 0.07 * share) * G : 0;
    }
    (this._plan.furniture || []).forEach((b, i) => { if (b.entity) this._$(`${this._uid}-furn${i}`).classList.toggle("active", this._isOpen(b.entity) || this._st(b.entity)?.state === "playing"); });
  }
  // WLED: effect family from the strip light's `effect` attribute (f.effects: false turns this off)
  _stripFx(f) { if (f.effects === false || !f.entity) return null; const s = this._st(f.entity); return s && s.state === "on" ? fpEffect(s.attributes.effect) : null; }
  // seconds per cycle from the WLED speed number (number.<name>_speed, 0-255), or f.speed_entity
  _fxDur(f) { const n = this._num(f.speed_entity || String(f.entity).replace(/^light\./, "number.") + "_speed"); return n == null ? 6 : +(1.5 + ((255 - n) / 255) * 10).toFixed(2); }
  // strip line thickness in px: fixture `width`, else card `strip_width`, else scaled default
  _stripW(f, k) { const w = f.width ?? this._config.strip_width; return w != null ? +w : k * this._gs; }
  // CO2 bands as the Netatmo app colours them: good < 1000 ppm, fair < 2000, poor above (co2_warn / co2_alert)
  _co2Band(v) { return v >= (this._config.co2_alert ?? 2000) ? "poor" : v >= (this._config.co2_warn ?? 1000) ? "fair" : "good"; }
  _roomEnts(id) { const s = new Set(); this._fixtures.filter((f) => f.room === id).forEach((f) => this._ents(f).forEach((e) => s.add(e))); return [...s]; }

  // swinging door: leaf rotates on its hinge (hinge: start|end of seg, swing: direction the open leaf points)
  // pocket door: closed = a bar across the gap; open = slid into the wall (pocket: start|end, the end it slides towards), muted dashes, never red
  _pocket(s, open) {
    const PR = this._proj, gs = this._gs, A = PR(s.seg[0]), B = PR(s.seg[1]);
    const [dx, dy] = s.pocket === "end" ? [B[0] - A[0], B[1] - A[1]] : [A[0] - B[0], A[1] - B[1]];
    this._doors = this._doors || {};
    const prev = this._doors[s.entity]; this._doors[s.entity] = open;
    const anim = prev !== undefined && prev !== open, to = open ? [dx, dy] : [0, 0], from = open ? [0, 0] : [dx, dy];
    const st = anim ? `style="--sx:${from[0]}px;--sy:${from[1]}px;--ex:${to[0]}px;--ey:${to[1]}px;animation:fp-slide .6s ease-in-out both"` : `style="transform:translate(${to[0]}px,${to[1]}px)"`;
    return `<g ${st}><line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" stroke-linecap="round" class="${open ? "pocket" : "door"}" stroke-width="${2.6 * gs}"/></g>`;
  }

  // aircon unit: a rounded wall cassette with a louvre slot and status LED. While it runs, a soft plume of
  // warm (heat) or cool (cool) air fans out from the louvre with wavy airflow lines drifting through it,
  // clipped to the room. rect [x,y,w,h] in plan units, normal = the way the air blows, flow = plume length.
  _climate(s) {
    const PR = this._proj, gs = this._gs, u = this._uid, [x, y, w, hh] = s.rect, st = this._st(s.entity);
    const mode = st ? st.state : "off", act = st && st.attributes ? st.attributes.hvac_action : null;
    const running = act ? !["off", "idle"].includes(act) : !["off", "unavailable", "unknown"].includes(mode);
    const m = act || mode || "", kind = m.startsWith("heat") ? "heat" : m.startsWith("cool") ? "cool" : m.startsWith("dry") ? "dry" : "fan";
    const n = s.normal || [0, 1], c = [x + w / 2, y + hh / 2], C = PR(c);
    const tip = PR([c[0] + n[0] * 10, c[1] + n[1] * 10]), K = Math.hypot(tip[0] - C[0], tip[1] - C[1]) / 10;
    const ang = (Math.atan2(tip[1] - C[1], tip[0] - C[0]) * 180) / Math.PI;
    const D = (n[0] ? w : hh) * K, Lw = (n[0] ? hh : w) * K, F = (s.flow || 95) * K, fr = D / 2; // depth, length, plume reach
    const col = { heat: "var(--fp-hot)", cool: "var(--fp-cold)", dry: "var(--fp-cold)", fan: "var(--fp-muted)" }[kind];
    const id = `${u}-ac-${(s.entity || "x").replace(/\W/g, "")}`, room = s.room || this._roomAt([c[0] + n[0] * (D / K), c[1] + n[1] * (D / K)]);
    let h = "";
    // horizontal swing (swing_mode H, H+V, H+C...): the plume sweeps side to side, `swing_angle` degrees each way (default 25)
    const swm = String((st && st.attributes && (st.attributes.swing_horizontal_mode || st.attributes.swing_mode)) || "");
    const hs = /(^|\+)H|horizontal|both|^on$/i.test(swm) && swm !== "off", sw = s.swing_angle ?? 25;
    if (running) {
      const y0 = Lw * 0.42, y1 = Lw * 0.5 + F * 0.42;
      h += `<defs><linearGradient id="${id}-pl" gradientUnits="userSpaceOnUse" x1="${fr}" y1="0" x2="${fr + F}" y2="0"><stop offset="0" stop-color="${col}" stop-opacity=".42"/><stop offset=".45" stop-color="${col}" stop-opacity=".14"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient>
        <linearGradient id="${id}-ln" gradientUnits="userSpaceOnUse" x1="${fr}" y1="0" x2="${fr + F * 0.9}" y2="0"><stop offset="0" stop-color="${col}" stop-opacity=".95"/><stop offset=".6" stop-color="${col}" stop-opacity=".45"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>`;
      let lines = "";
      for (let i = 0; i < 4; i++) {
        const t0 = -0.3 + (0.6 * i) / 3, ys = t0 * Lw * 0.8, ye = t0 * (Lw + F * 0.8), a = (i % 2 ? 1 : -1) * Lw * 0.09;
        const p = `M${fr + 1},${ys.toFixed(1)} C${(fr + F * 0.3).toFixed(1)},${(ys + a).toFixed(1)} ${(fr + F * 0.55).toFixed(1)},${(ye - a).toFixed(1)} ${(fr + F * 0.9).toFixed(1)},${ye.toFixed(1)}`;
        lines += `<path d="${p}" class="air-ln" stroke="url(#${id}-ln)" stroke-width="${(1.1 * gs).toFixed(2)}" stroke-dasharray="${(7 * gs).toFixed(1)} ${(9 * gs).toFixed(1)}" style="--dp:${(16 * gs).toFixed(1)}px;animation-delay:${(-i * 0.37).toFixed(2)}s;animation-duration:${kind === "fan" ? 2.6 : 1.9}s"/>`;
      }
      h += `<g ${room ? `clip-path="url(#${u}-c-${room})"` : ""}><g transform="translate(${C[0]},${C[1]}) rotate(${ang.toFixed(2)})">
        <g ${hs ? `class="air-swing" style="--sw:${sw}deg;--sp:${s.swing_period ?? 14}s;transform-origin:${fr.toFixed(2)}px 0px"` : ""}><path d="M${fr},${-y0} L${fr + F},${-y1} Q${fr + F * 1.08},0 ${fr + F},${y1} L${fr},${y0} Z" fill="url(#${id}-pl)" class="air-plume" filter="url(#${u}-og)"/>${lines}</g></g></g>`;
    }
    // the unit itself: body, louvre slot on the air side, a tiny LED at one end
    h += `<g transform="translate(${C[0]},${C[1]}) rotate(${ang.toFixed(2)})" class="acu ${running ? kind : "off"}">
      <rect x="${-fr}" y="${-Lw / 2}" width="${D}" height="${Lw}" rx="${(Math.min(D, Lw) * 0.38).toFixed(2)}" class="acu-body" stroke-width="${(1.1 * gs).toFixed(2)}"/>
      <line x1="${(fr * 0.45).toFixed(2)}" y1="${(-Lw * 0.36).toFixed(2)}" x2="${(fr * 0.45).toFixed(2)}" y2="${(Lw * 0.36).toFixed(2)}" class="acu-vent" stroke-width="${(1.3 * gs).toFixed(2)}" stroke-linecap="round"/>
      <circle cx="${(-fr * 0.3).toFixed(2)}" cy="${(Lw * 0.36).toFixed(2)}" r="${(1.1 * gs).toFixed(2)}" class="acu-led"/></g>`;
    return h;
  }

  // mmWave presence (Apollo MSR-2 etc.): nothing when the room is empty. While someone is there, a faint fan shows the
  // sensor's field of view (at = sensor, aim = a point it faces, fov degrees, range plan units) with a dot at the reported
  // distance (distance entity in cm, unit_cm cm per plan unit): brighter when moving (moving entity), breathing when still.
  // presence_style "seat" (card or sensor `style`): when the target is still and near one of `seats`, that seat lights instead.
  _presence(s) {
    if (!this._isOpen(s.entity)) return "";
    const PR = this._proj, gs = this._gs, u = this._uid, [ax, ay] = s.at;
    const dx0 = s.aim[0] - ax, dy0 = s.aim[1] - ay, L0 = Math.hypot(dx0, dy0) || 1, ux = dx0 / L0, uy = dy0 / L0;
    const range = s.range || 320, fov = ((s.fov ?? 110) * Math.PI) / 180, base = Math.atan2(uy, ux);
    const A = PR(s.at), T = PR([ax + ux * 10, ay + uy * 10]), K = Math.hypot(T[0] - A[0], T[1] - A[1]) / 10;
    const room = s.room || this._roomAt([ax + ux * 25, ay + uy * 25]), clip = room ? `clip-path="url(#${u}-c-${room})"` : "";
    const id = `${u}-pr-${(s.entity || "x").replace(/\W/g, "")}`, moving = s.moving ? this._isOpen(s.moving) : false;
    const pts = [A];
    for (let k = 0; k <= 18; k++) { const a = base - fov / 2 + (fov * k) / 18; pts.push(PR([ax + Math.cos(a) * range, ay + Math.sin(a) * range])); }
    let h = `<defs><radialGradient id="${id}-g" gradientUnits="userSpaceOnUse" cx="${A[0]}" cy="${A[1]}" r="${(range * K).toFixed(1)}"><stop offset="0" stop-color="var(--fp-motion)" stop-opacity=".22"/><stop offset=".55" stop-color="var(--fp-motion)" stop-opacity=".07"/><stop offset="1" stop-color="var(--fp-motion)" stop-opacity="0"/></radialGradient></defs>`;
    h += `<g ${clip}><path d="M${pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" L")}Z" fill="url(#${id}-g)" class="pres-fan" filter="url(#${u}-og)"/><!--fp-anim-->`;
    // where the target is: along the sensor's aim at the reported distance
    const dcm = s.distance ? this._num(s.distance) : null;
    const du = Math.max(18, Math.min(range * 0.95, dcm != null ? dcm / (s.unit_cm || 1.18) : L0));
    const P = [ax + ux * du, ay + uy * du];
    const style = s.style || s.presence_style || this._config.presence_style || "dot";
    let seat = null;
    if (style === "seat" && Array.isArray(s.seats)) {
      // the radar knows distance, not direction: match on distance from the sensor (seat_band plan units either side),
      // ignore the moving flag (typing at a desk trips it), and hold the seat for seat_hold seconds through brief blips
      const band = s.seat_band ?? 75, hold = (s.seat_hold ?? 30) * 1000, now = Date.now();
      let best = Infinity;
      for (const q of s.seats) { const d = Math.abs(Math.hypot(q[0] - ax, q[1] - ay) - du); if (d < best) { best = d; seat = q; } }
      this._seated = this._seated || {};
      const k = s.entity, held = this._seated[k];
      if (best <= band) this._seated[k] = { seat, t: now };
      else if (held && now - held.t < hold) seat = held.seat;
      else seat = null;
      if (!seat) return h + "</g>"; // present but away from the desk: the fan alone says someone's in the room
    }
    if (style === "arc" && !seat) {
      // the radar knows how far, not which way: a soft band across the whole fan at that distance
      const band = s.arc_width || 26, pt = (a, r) => PR([ax + Math.cos(a) * r, ay + Math.sin(a) * r]), N = 18;
      const r0 = Math.max(6, du - band / 2), r1 = du + band / 2, outer = [], inner = [];
      for (let k = 0; k <= N; k++) { const a = base - fov / 2 + (fov * k) / N; outer.push(pt(a, r1)); inner.unshift(pt(a, r0)); }
      const d = "M" + [...outer, ...inner].map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" L") + "Z";
      h += `<path d="${d}" class="pres-arc${moving ? " moving" : ""}" filter="url(#${u}-og)"/>`;
      return h + "</g>";
    }
    if (seat) {
      // a top-down chair facing its desk (`facing`, plan direction): seat pad + backrest, purple with a soft glow, breathing
      const sz = s.seat_size || 44, f = s.facing || [0, 1], C = PR(seat), F = PR([seat[0] + f[0] * 10, seat[1] + f[1] * 10]);
      const z = (sz * Math.hypot(F[0] - C[0], F[1] - C[1])) / 10, ang = (Math.atan2(F[1] - C[1], F[0] - C[0]) * 180) / Math.PI;
      const pad = `<rect x="${(-z * 0.3).toFixed(1)}" y="${(-z * 0.4).toFixed(1)}" width="${(z * 0.72).toFixed(1)}" height="${(z * 0.8).toFixed(1)}" rx="${(z * 0.2).toFixed(1)}"/>`;
      const back = `<rect x="${(-z * 0.5).toFixed(1)}" y="${(-z * 0.46).toFixed(1)}" width="${(z * 0.13).toFixed(1)}" height="${(z * 0.92).toFixed(1)}" rx="${(z * 0.065).toFixed(1)}"/>`;
      h += `<g transform="translate(${C[0].toFixed(1)},${C[1].toFixed(1)}) rotate(${ang.toFixed(1)})">
        <g class="pres-seat-glow" stroke-width="${(4 * gs).toFixed(1)}" filter="url(#${u}-og)">${pad}${back}</g>
        <g class="pres-seat" stroke-width="${(1.3 * gs).toFixed(1)}" stroke-linejoin="round">${pad}${back}</g></g>`;
    } else {
      const [x, y] = PR(P);
      h += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(9 * gs).toFixed(1)}" class="pres-halo${moving ? " moving" : ""}"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(3.6 * gs).toFixed(1)}" class="pres-dot${moving ? " moving" : ""}"/>`;
    }
    return h + "</g>";
  }

  _door(s, open) {
    const PR = this._proj, gs = this._gs, D = Math.PI / 180;
    const [p0, p1] = s.hinge === "end" ? [s.seg[1], s.seg[0]] : [s.seg[0], s.seg[1]];
    const H = PR(p0), E = PR(p1), L = Math.hypot(E[0] - H[0], E[1] - H[1]);
    const ac = Math.atan2(E[1] - H[1], E[0] - H[0]) / D;
    const sw = s.swing || [0, -1], Q = PR([p0[0] + sw[0] * 10, p0[1] + sw[1] * 10]);
    const ao = Math.atan2(Q[1] - H[1], Q[0] - H[0]) / D;
    let d = ((ao - ac + 540) % 360) - 180; d = Math.sign(d || 1) * (s.angle ?? Math.abs(d));
    this._doors = this._doors || {};
    const prev = this._doors[s.entity]; this._doors[s.entity] = open;
    const anim = prev !== undefined && prev !== open, to = open ? d : 0;
    const st = anim ? `style="--fa:${open ? 0 : d}deg;--fb:${to}deg;animation:fp-door .45s ease-in-out both"` : `style="transform:rotate(${to}deg)"`;
    const x2 = (L * Math.cos(ac * D)).toFixed(2), y2 = (L * Math.sin(ac * D)).toFixed(2), ln = `x1="0" y1="0" x2="${x2}" y2="${y2}" stroke-linecap="round"`;
    let h = "";
    if (open) {
      const ex = H[0] + L * Math.cos((ac + d) * D), ey = H[1] + L * Math.sin((ac + d) * D);
      h += `<path d="M${E[0]},${E[1]} A${L},${L} 0 0 ${d > 0 ? 1 : 0} ${ex.toFixed(2)},${ey.toFixed(2)}" class="door-arc${anim ? " anim" : ""}" stroke-width="${1.1 * gs}"/>`;
    }
    h += `<g transform="translate(${H[0]},${H[1]})"><g class="leaf" ${st}>${open ? `<line ${ln} class="open-glow" stroke-width="${7 * gs}"/><line ${ln} class="open" stroke-width="${3 * gs}"/>` : `<line ${ln} class="door" stroke-width="${2.6 * gs}"/>`}</g></g>`;
    return h;
  }

  _tvOn(s) { const st = this._st(s.entity)?.state; return ["on", "playing", "paused", "idle", "buffering"].includes(st); }
  // TV light cone (v1.2.7): a soft cone from the screen towards `aim`, clipped to its room. It sits in its own
  // HTML-level layer; the flicker (opacity) and the colour drift (hue-rotate) both animate that layer only, which the compositor
  // does without redrawing anything (measured at 6x CPU throttle: same main-thread time as no TV). Animating the gradient's
  // stop-color instead cost ~30% CPU, so don't. `tv_animation: false` keeps it steady; `strength` / card `tv_strength` set how bright.
  _tvLayer() {
    const PR = this._proj, gs = this._gs, C = this._config, u = this._uid, tvs = (this._config.sensors || []).filter((s) => s.kind === "tv" && s.seg && this._tvOn(s));
    let h = "";
    tvs.forEach((s, i) => {
      const [A, B] = s.seg, mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1;
      let nx = dy / L, ny = -dx / L;
      const aim = s.aim || [mx + nx, my + ny]; if ((aim[0] - mx) * nx + (aim[1] - my) * ny < 0) { nx = -nx; ny = -ny; }
      const R = s.reach ?? 230, sp = ((s.spread ?? 24) * Math.PI) / 180, rot = (x, y, g) => [x * Math.cos(g) - y * Math.sin(g), x * Math.sin(g) + y * Math.cos(g)];
      // which screen end swings which way: the end on the left of the facing direction opens to the left
      const left = (A[0] - mx) * -ny + (A[1] - my) * nx < 0 ? A : B, right = left === A ? B : A;
      const e1 = rot(nx, ny, -sp), e2 = rot(nx, ny, sp);
      const pts = [right, [right[0] + e2[0] * R, right[1] + e2[1] * R], [left[0] + e1[0] * R, left[1] + e1[1] * R], left].map(PR);
      const p0 = PR([mx, my]), p1 = PR([mx + nx * R, my + ny * R]), k = Math.max(0, Math.min(1, s.strength ?? C.tv_strength ?? 0.3));
      const room = s.room || this._roomAt([mx + nx * 20, my + ny * 20]), r = room && this._rooms.find((x) => x.id === room);
      const col = s.color || "var(--fp-tv)";
      h += `<defs>${r ? `<clipPath id="${u}-tvc${i}"><polygon points="${r.pts.map((p) => PR(p).join(",")).join(" ")}"/></clipPath>` : ""}<linearGradient id="${u}-tvg${i}" gradientUnits="userSpaceOnUse" x1="${p0[0].toFixed(1)}" y1="${p0[1].toFixed(1)}" x2="${p1[0].toFixed(1)}" y2="${p1[1].toFixed(1)}"><stop offset="0" class="tvst" style="stop-color:${col};stop-opacity:${(k * 1.4).toFixed(2)}"/><stop offset="1" class="tvst" style="stop-color:${col};stop-opacity:0"/></linearGradient><filter id="${u}-tvf" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${(6 * gs).toFixed(1)}"/></filter></defs>`;
      h += `<g ${r ? `clip-path="url(#${u}-tvc${i})"` : ""}><polygon points="${pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")}" fill="url(#${u}-tvg${i})" filter="url(#${u}-tvf)"/></g>`;
    });
    const el = this._$("tvl"); if (!el) return;
    const anim = tvs.length && C.tv_animation !== false;
    el.classList.toggle("flk", !!anim);
    if (h !== this._lastTv) { this._lastTv = h; el.innerHTML = h; }
  }

  // ---------- overlay: icons, openings, labels, tap areas ----------
  _overlay() {
    const PR = this._proj, gs = this._gs; let h = "", mot = "", lp = "";
    h += `<defs><radialGradient id="${this._uid}-mg"><stop offset="0" stop-color="var(--fp-motion)" stop-opacity=".45"/><stop offset=".5" stop-color="var(--fp-motion)" stop-opacity=".16"/><stop offset="1" stop-color="var(--fp-motion)" stop-opacity="0"/></radialGradient><filter id="${this._uid}-og" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="${2.2 * gs}"/></filter>${this._rooms.map((r) => `<clipPath id="${this._uid}-c-${r.id}"><polygon points="${r.pts.map((p) => PR(p).join(",")).join(" ")}"/></clipPath>`).join("")}</defs>`;
    for (const r of this._rooms) if (r.tap !== false) h += `<polygon class="hit" data-room="${r.id}" points="${r.pts.map((p) => PR(p).join(",")).join(" ")}"/>`;
    for (const f of this._fixtures) {
      if (f.type === "strip") {
        if (f.line === false) continue; // glow only: no hard line for the strip itself (cove/ceiling strips)
        const a = PR(f.at), b = PR(f.to), st = this._fx(f);
        const c = st.on ? fpRgb(this._dark() ? st.rgb.map((v) => v + (255 - v) * 0.55) : st.rgb.map((v) => v * 0.85)) : null;
        if (st.on && this._stripFx(f) === "rainbow") {
          // overlay line in the same moving rainbow, projected coords
          const gid = `${f._id}-orb`, D = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / D, uy = (b[1] - a[1]) / D;
          h += `<defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" spreadMethod="repeat">${fpRainbowStops()}<animateTransform attributeName="gradientTransform" type="translate" from="0 0" to="${(ux * D).toFixed(2)} ${(uy * D).toFixed(2)}" dur="${this._fxDur(f)}s" repeatCount="indefinite"/></linearGradient></defs>`;
          h += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke-linecap="round" stroke="url(#${gid})" stroke-width="${this._stripW(f, 1.8)}"/>`;
        } else if (st.on) h += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke-linecap="round" stroke="${c}" stroke-width="${this._stripW(f, 1.5)}"/>`;
        continue;
      }
      const [x, y] = PR(f.at);
      if (f.type === "washer") {
        const uS = f.up ? this._light(f.up) : null, dS = f.down ? this._light(f.down) : null;
        const on = (uS && uS.on) || (dS && dS.on), z = 3.6 * gs;
        const sz = f.size || [1, 1], zx = z * sz[0], zy = z * sz[1]; // size: [depth, length along the wall]
        const col = on ? fpRgb((uS && uS.on ? uS : dS).rgb) : null;
        h += `<g transform="translate(${x},${y}) rotate(${fpAng(f.normal || [1, 0])})">
          <rect x="${-zx}" y="${-zy}" width="${2 * zx}" height="${2 * zy}" rx="${f.round ? (Math.min(zx, zy) * Math.min(1, f.round)).toFixed(2) : 1.2}" ${on ? `fill="${col}"` : `class="g-off"`}/>
          ${uS && uS.on && f.up !== f.down ? `<rect x="${-zx - 1.8}" y="${-zy}" width="1.4" height="${2 * zy}" fill="#fff" opacity=".9"/>` : ""}
          ${dS && dS.on && f.up !== f.down ? `<rect x="${zx + 0.6}" y="${-zy}" width="1.4" height="${2 * zy}" fill="#fff" opacity=".9"/>` : ""}</g>`;
        continue;
      }
      const st = this._light(f.entity, f.kelvin);
      if (f.type === "point" && f.glyph === "none") {
        // hidden source: light only, no symbol (rooms whose label sits on the light)
      } else if (f.type === "point" && f.glyph === "disc") {
        // a plain ring: coloured outline with an edge glow when on, dim outline when off
        const R = (f.glyph_size || 1) * 5 * gs;
        h += st.on ? `<g transform="translate(${x},${y})"><circle r="${R}" fill="none" stroke="${fpRgb(st.rgb)}" stroke-width="${3 * gs}" opacity=".7" filter="url(#${this._uid}-og)"/><circle r="${R}" fill="none" stroke="${fpRgb(st.rgb)}" stroke-width="${1.5 * gs}"/></g>`
          : `<circle cx="${x}" cy="${y}" r="${R}" class="${st.na ? "g-na" : "g-off"}"/>`;
      } else if (f.type === "point" && f.glyph === "lamp") {
        // a lamp seen from above: shade ring with a soft tint; the ring fills clockwise with brightness
        const R = (f.glyph_size || 1) * 5.2 * gs;
        const bulbs = Array.isArray(f.bulbs) && f.bulbs.length > 1 ? f.bulbs.map((e) => this._light(e, f.kelvin)) : null;
        if (!st.on) h += `<circle cx="${x}" cy="${y}" r="${R}" class="${st.na ? "g-na" : "g-off"}"/>`;
        else if (bulbs) {
          // a multi-bulb lamp (e.g. a 3-head floor lamp): the ring splits into one segment per bulb,
          // each tinted in its own colour and filled clockwise to its own brightness
          const n = bulbs.length, span = (2 * Math.PI) / n, gap = 0.22, a00 = -Math.PI / 2;
          const p = (a, r = R) => `${(x + r * Math.cos(a)).toFixed(2)},${(y + r * Math.sin(a)).toFixed(2)}`;
          const seg = (a0, a1) => `M${p(a0)} A${R},${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}`;
          bulbs.forEach((b, i) => {
            const s0 = a00 + i * span + gap / 2, s1 = a00 + (i + 1) * span - gap / 2;
            h += `<path d="M${x},${y} L${p(s0 - gap / 2)} A${R},${R} 0 0 1 ${p(s1 + gap / 2)} Z" fill="${b.on ? fpRgb(b.rgb) : "none"}" fill-opacity=".22"/>`;
            h += `<path d="${seg(s0, s1)}" fill="none" stroke="var(--fp-muted)" stroke-width="${1 * gs}" stroke-opacity=".35"/>`;
            if (b.on) {
              const e = s0 + (s1 - s0) * Math.max(0.04, Math.min(1, b.bri)), c = fpRgb(b.rgb);
              h += `<path d="${seg(s0, e)}" fill="none" stroke="${c}" stroke-width="${3 * gs}" opacity=".6" filter="url(#${this._uid}-og)"/><path d="${seg(s0, e)}" fill="none" stroke="${c}" stroke-width="${1.6 * gs}" stroke-linecap="round"/>`;
            }
          });
        } else {
          const c = fpRgb(st.rgb), b = Math.max(0.02, Math.min(1, st.bri ?? 1)), a0 = -Math.PI / 2, a1 = a0 + 2 * Math.PI * b * 0.9999;
          const p = (a) => `${(x + R * Math.cos(a)).toFixed(2)},${(y + R * Math.sin(a)).toFixed(2)}`;
          // a full ring (100%, or an on/off light) is drawn as two half arcs: one arc back to its own start draws nothing
          const arc = b >= 0.995 ? `M${p(a0)} A${R},${R} 0 1 1 ${p(a0 + Math.PI)} A${R},${R} 0 1 1 ${p(a0)}` : `M${p(a0)} A${R},${R} 0 ${b > 0.5 ? 1 : 0} 1 ${p(a1)}`;
          h += `<circle cx="${x}" cy="${y}" r="${R}" fill="${c}" fill-opacity=".22" stroke="var(--fp-muted)" stroke-width="${1 * gs}" stroke-opacity=".35"/>`
            + `<path d="${arc}" fill="none" stroke="${c}" stroke-width="${3 * gs}" opacity=".6" filter="url(#${this._uid}-og)"/>`
            + `<path d="${arc}" fill="none" stroke="${c}" stroke-width="${1.6 * gs}" stroke-linecap="round"/>`;
        }
      } else if (f.type === "point") {
        h += st.na ? `<circle cx="${x}" cy="${y}" r="${3.6 * gs}" class="g-na"/>`
          : st.on ? `<circle cx="${x}" cy="${y}" r="${3.4 * gs}" fill="${fpRgb(st.rgb)}"/>`
          : `<circle cx="${x}" cy="${y}" r="${3.4 * gs}" class="g-off"/>`;
      } else if (f.type === "zone" && this._spots(f)) {
        // spot circuits drawn as their individual downlights: light only, no symbol
      } else if (f.type === "zone") {
        const c = st.on ? fpRgb(st.rgb) : null;
        h += `<g transform="translate(${x},${y})"><circle r="${4.6 * gs}" ${st.on ? `fill="none" stroke="${c}" stroke-width="1.4"` : `class="${st.na ? "g-na" : "g-off"}"`}/><circle r="${1.6 * gs}" ${st.on ? `fill="${c}"` : `class="g-dot"`}/></g>`;
      }
    }
    for (const s of this._config.sensors || []) {
      const v = this._isOpen(s.entity);
      if (s.seg && s.kind === "door" && s.hinge) { h += this._door(s, v); continue; }
      if (s.seg && s.kind === "door" && s.pocket) { h += this._pocket(s, v); continue; }
      // looping drawings (aircon, presence, extractor fans) go in their own layer (#ovl, v1.6.2): while they move, the browser
      // repaints only them, not every label, opening and tap area of the overlay
      if (s.kind === "climate") { lp += this._climate(s); continue; }
      if (s.kind === "presence") {
        // presence: the still field of view stays in the overlay; the dot, seat and arcs breathe as one box on the graphics chip
        const pr = this._presence(s), cut = pr.indexOf("<!--fp-anim-->");
        if (cut < 0) { h += pr; continue; }
        const open = pr.lastIndexOf("<g ", cut), mv = s.moving ? this._isOpen(s.moving) : false;
        h += pr.slice(0, cut) + "</g>";
        mot += `<svg class="pp${mv ? "" : " br"}" width="${this._ovW}" height="${this._ovH}" viewBox="0 0 ${this._ovW} ${this._ovH}">${pr.slice(open, pr.indexOf(">", open) + 1)}${pr.slice(cut + 14)}</svg>`;
        continue;
      }
      if (s.kind === "tv") {
        // TV (v1.2.7): the screen is a line on the unit, cool screen blue when in use; its light cone lives in its own layer (_tvLayer)
        const on = this._tvOn(s), [a, b] = s.seg.map(PR);
        h += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" class="tvs${on ? " on" : ""}" stroke-width="${(on ? 2.2 : 1.6) * gs}" stroke-linecap="round"${on && s.color ? ` style="stroke:${s.color}"` : ""}/>`;
        continue;
      }
      if (s.seg) {
        const a = PR(s.seg[0]), b = PR(s.seg[1]), L = `x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke-linecap="round"`;
        if (v) h += `<line ${L} class="open-glow" stroke-width="${9 * gs}"/><line ${L} class="open" stroke-width="${3.2 * gs}"/>`;
        else h += `<line ${L} class="${s.kind === "door" ? "door" : "glass"}" stroke-width="${(s.kind === "door" ? 2.6 : 2.6) * gs}"/>`;
      } else if (s.kind === "hatch") {
        // loft hatch: square with a ladder; light colour + glow when its light is on, open colour when the hatch is open
        const [cx, cy] = s.at, hw = (s.size || 26) / 2, P2 = (dx, dy) => PR([cx + dx, cy + dy]).join(",");
        const sq = `M${P2(-hw, -hw)} L${P2(hw, -hw)} L${P2(hw, hw)} L${P2(-hw, hw)} Z`;
        const rx = hw * 0.32, ry = hw * 0.72, rungs = [-0.45, 0, 0.45].map((t) => `M${P2(-rx, ry * t)} L${P2(rx, ry * t)}`).join(" ");
        const ladder = `M${P2(-rx, -ry)} L${P2(-rx, ry)} M${P2(rx, -ry)} L${P2(rx, ry)} ${rungs}`;
        const ls = s.light ? this._light(s.light) : null, lit = ls && ls.on;
        const col = v ? "var(--fp-open)" : lit ? fpRgb(ls.rgb) : null;
        if (col) h += `<path d="${sq}" fill="none" stroke="${col}" stroke-width="${3 * gs}" opacity=".6" filter="url(#${this._uid}-og)"/>`;
        h += `<path d="${sq}" ${col ? `fill="none" stroke="${col}" stroke-width="${1.4 * gs}"` : `class="hatch"`} stroke-linejoin="round"/>`;
        h += `<path d="${ladder}" ${col ? `fill="none" stroke="${col}" stroke-width="${0.9 * gs}" opacity=".8"` : `class="hatch ladder"`} stroke-linecap="round"/>`;
      } else if (s.kind === "fan") {
        // extractor fan: hidden when off; three green blades spinning when it runs (v1.1.1: no circle, same green as the fan tiles)
        const [x, y] = PR(s.at), on = this._st(s.entity)?.state === "on", k = ((s.size || 18) * gs) / 24;
        const blade = "M12 10c-1-4 0-7 3-7s3 4-1 7z";
        if (on) mot += `<svg class="xf" viewBox="0 0 24 24" style="left:${(x - 12 * k).toFixed(2)}px;top:${(y - 12 * k).toFixed(2)}px;width:${(24 * k).toFixed(2)}px;height:${(24 * k).toFixed(2)}px"><g class="xfan on"><circle cx="12" cy="12" r="2"/><path d="${blade}"/><path d="${blade}" transform="rotate(120 12 12)"/><path d="${blade}" transform="rotate(240 12 12)"/></g></svg>`;
      } else if (s.kind === "velux") {
        // roof window glyph (traced from a classic skylight icon), glass colour when shut, open colour when open
        const [x, y] = PR(s.at), k = (s.size || 12) * gs / 256;
        h += `<path transform="translate(${x},${y}) scale(${k.toFixed(4)})" d="${FP_VELUX}" fill-rule="evenodd" class="${v ? "velux open-fill" : "velux"}"/>`;
      } else if (s.kind === "motion" && v) {
        const [x, y] = PR(s.at), room = s.room || this._roomAt(s.at);
        // v1.6.2: the glow and the two rings are HTML in their own layer (#mot), so the browser moves them on the graphics
        // chip; as SVG they repainted the plan every frame while anything detected motion (slow on small wall PCs)
        const rp = this._rooms.find((r) => r.id === room), R = 11 * gs, G = 30 * gs, px = (v) => v.toFixed(1) + "px";
        mot += `<div class="mc"${rp ? ` style="clip-path:polygon(${rp.pts.map((p) => PR(p).map(px).join(" ")).join(",")})"` : ""}><i class="mg" style="left:${px(x - G)};top:${px(y - G)};width:${px(2 * G)};height:${px(2 * G)}"></i><i class="mr" style="left:${px(x - R - 1.1)};top:${px(y - R - 1.1)};width:${px(2 * R + 2.2)};height:${px(2 * R + 2.2)}"></i><i class="mr p2" style="left:${px(x - R - 1.1)};top:${px(y - R - 1.1)};width:${px(2 * R + 2.2)};height:${px(2 * R + 2.2)}"></i></div>`;
        h += `<circle cx="${x}" cy="${y}" r="${3.6 * gs}" class="motion-dot"/>`;
      }
    }
    for (const c of this._config.cameras || []) {
      const [x, y] = PR(c.at), z = gs, live = this._st(c.entity) && !["unavailable", "unknown"].includes(this._st(c.entity).state);
      h += `<g transform="translate(${x},${y}) rotate(${c.rotate || 0}) scale(${z})" class="cam ${live ? "" : "na"}"><rect x="-6" y="-3.2" width="9" height="6.4" rx="1.4"/><path d="M3,-1.8 L7,-3.6 L7,3.6 L3,1.8 Z"/><line x1="-3" y1="3.2" x2="-4.5" y2="7"/></g>`;
    }
    for (const r of this._rooms) {
      if (!r.label) continue;
      const [x, y] = PR(r.label), lit = this._roomEnts(r.id).some((e) => this._light(e).on);
      const t = this._num(r.temperature), hu = this._num(r.humidity);
      let cls = "tmp"; if (t != null) { if (r.neutral) cls += " neutral"; else if (t < (this._config.cold ?? 16)) cls += " cold"; else if (t > (this._config.hot ?? 24)) cls += " hot"; }
      // every room: name centred on its label point, a small reading line just below it
      const ls = (this._config.label_size ?? 9) * gs, ts = (this._config.reading_size ?? 7.5) * gs;
      h += `<text class="lbl ${lit ? "lit" : ""}" x="${x}" y="${y}" style="font-size:${ls}px">${r.name || ""}</text>`;
      // reading line: temperature · humidity · CO2 (a small coloured dot and ppm, Netatmo bands)
      const co = this._num(r.co2), parts = [];
      if (t != null) parts.push(`${t.toFixed(1)}°`);
      if (t != null && hu != null && this._config.humidity !== false) parts.push(`${Math.round(hu)}%`);
      // CO2 is just the coloured dot by default (details live in the room's popup); co2_ppm: true adds the number
      // co2_style: "text" (default, a tinted CO₂ tag) or "dot" (a larger coloured dot)
      const band = co != null ? this._co2Band(co) : null, ppm = this._config.co2_ppm ? ` ${Math.round(co)}` : "";
      const dot = co == null ? "" : (this._config.co2_style === "dot"
        ? `<tspan class="co2 ${band}" style="font-size:1.2em" dy=".06em">●</tspan><tspan dy="-.06em">${ppm}</tspan>`
        : `<tspan class="co2 ${band} tag">CO₂${ppm}</tspan>`);
      if (parts.length || dot) h += `<text class="${cls}" x="${x}" y="${y + ts * 1.45}" style="font-size:${ts}px">${parts.join(" · ")}${parts.length && dot ? (this._config.co2_style === "dot" ? " " : " · ") : ""}${dot}</text>`;
    }
    this._tvLayer();
    const mo = this._$("mot");
    if (mo && mot !== this._lastMot) {
      this._lastMot = mot; mo.innerHTML = mot;
      // same page clock as the SVG loops, so a redraw doesn't restart a pulse mid-ring
      try { for (const a of mo.getAnimations({ subtree: true })) a.startTime = 0; } catch (e) { /* restarts */ }
    }
    const ol = this._$("ovl");
    if (ol && lp !== this._lastLp) {
      this._lastLp = lp; ol.innerHTML = lp;
      try { for (const a of ol.getAnimations({ subtree: true })) if (a.effect && a.effect.getTiming().iterations === Infinity) a.startTime = 0; } catch (e) { /* restarts */ }
    }
    const ov = this._$("ov");
    if (h === this._lastOv) return; // unchanged: keep the DOM so animations and hover are not restarted
    this._lastOv = h;
    // swap only the parts that changed: rebuilding the whole overlay (every temperature tick) made Android WebView blink
    const tmp = document.createElementNS("http://www.w3.org/2000/svg", "svg"); tmp.innerHTML = h;
    const nk = [...tmp.childNodes], ok = [...ov.childNodes];
    if (nk.length !== ok.length) ov.replaceChildren(...nk);
    else nk.forEach((n, i) => { if (!ok[i].isEqualNode(n)) ov.replaceChild(n, ok[i]); });
    // looping animations (aircon swing and airflow, motion pulses) run on the page clock, so a redraw
    // from any other entity's change picks them up mid-cycle instead of restarting them; one-shot ones (doors) play as new
    try {
      for (const a of ov.getAnimations({ subtree: true })) if (a.effect && a.effect.getTiming().iterations === Infinity) a.startTime = 0;
    } catch (e) { /* older browsers: animations simply restart */ }
    ov.querySelectorAll(".hit").forEach((p) => (p.onclick = () => this._tap(p.dataset.room)));
  }

  // glow level: follows brightness unless `dimming: false` on the fixture (or card `point_dimming: false` for all point lights)
  _lvl(f, st) {
    const dim = f.dimming ?? (f.type === "point" ? this._config.point_dimming : undefined) ?? true;
    return dim ? fpLvl(st) : st && st.on ? 1 : 0;
  }
  _spots(f) { return !!(this._config.show_spotlights && Array.isArray(f.spots) && f.spots.length); }

  _roomAt([x, y]) { // which room polygon holds this point (ray casting)
    for (const r of this._rooms) {
      let inside = false; const p = r.pts;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
      }
      if (inside) return r.id;
    }
    return null;
  }

  _tap(id) {
    const r = this._rooms.find((x) => x.id === id);
    if (!r) return;
    if (r.panel && this._config.panel_mode !== "inline" && this._pPopup(r)) return;
    if (r.panel && this._pOpen(id)) return;
    if (!r.tap) return;
    this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: r.tap }, bubbles: true, composed: true }));
  }

  _chips() {
    const el = this._$("chips"); if (!el) return;
    const lit = this._rooms.filter((r) => this._roomEnts(r.id).some((e) => this._light(e).on)).length;
    const open = (this._config.sensors || []).filter((s) => s.kind !== "motion" && s.kind !== "presence" && s.kind !== "climate" && s.kind !== "fan" && s.kind !== "tv" && s.count !== false && this._isOpen(s.entity)).length;
    const co2s = this._rooms.map((r) => this._num(r.co2)).filter((v) => v != null);
    const stuffy = co2s.filter((v) => v >= (this._config.co2_warn ?? 1000)).length, worst = co2s.length ? this._co2Band(Math.max(...co2s)) : null;
    const air = co2s.length ? `<span class="chip"><i class="co2 ${worst}"></i>${stuffy ? `${stuffy} stuffy` : "Air good"}</span>` : "";
    const temps = this._rooms.filter((r) => !r.neutral).map((r) => this._num(r.temperature)).filter((v) => v != null);
    const avg = temps.length ? temps.reduce((a, b) => a + b, 0) / temps.length : null;
    const html = `<span class="chip ${lit ? "lit" : ""}"><i></i>${lit ? `${lit} room${lit > 1 ? "s" : ""} lit` : "All off"}</span>
      <span class="chip ${open ? "alert" : ""}"><i></i>${open ? `${open} open` : "All closed"}</span>
      ${avg != null ? `<span class="chip"><i class="t${avg < (this._config.cold ?? 16) ? " cold" : avg > (this._config.hot ?? 24) ? " hot" : ""}"></i>${avg.toFixed(1)}° avg</span>` : ""}${air}`;
    if (html !== this._lastChips) { this._lastChips = html; el.innerHTML = html; }
  }

  _css() {
    return `
      :host{display:block;
        --fp-text:var(--primary-text-color);--fp-fan:var(--floorplan-fan-color,var(--success-color,#4caf50));--fp-tv:var(--floorplan-tv-color,#9ec8ff);--fp-muted:var(--secondary-text-color);
        --fp-wall:var(--floorplan-wall-color,color-mix(in srgb,var(--secondary-text-color) 80%,var(--ha-card-background,var(--card-background-color,#1c1c1c))));
        --fp-wallside:var(--floorplan-wall-side-color,color-mix(in srgb,var(--secondary-text-color) 40%,var(--ha-card-background,var(--card-background-color,#1c1c1c))));
        --fp-floor:var(--floorplan-floor-color,color-mix(in srgb,var(--primary-text-color) 3%,transparent));
        --fp-glass:var(--floorplan-glass-color,#8fbcf2);--fp-open:var(--floorplan-open-color,var(--error-color,#ff5a6a));
        --fp-motion:var(--floorplan-motion-color,var(--purple-color,#a78bfa));
        --fp-co2-good:color-mix(in srgb,var(--floorplan-co2-good-color,var(--success-color,#4caf50)) 70%,var(--fp-muted));
        --fp-co2-fair:color-mix(in srgb,var(--floorplan-co2-fair-color,var(--warning-color,#ffa600)) 70%,var(--fp-muted));
        --fp-co2-poor:color-mix(in srgb,var(--floorplan-co2-poor-color,var(--error-color,#db4437)) 70%,var(--fp-muted));--fp-hot:var(--floorplan-hot-color,#ff9a5a);--fp-cold:var(--floorplan-cold-color,#6ab8ff)}
      ha-card{overflow:hidden;padding-bottom:6px;position:relative;contain:paint;isolation:isolate}
      :host([fp-paused]) *{animation-play-state:paused!important}
      .head{padding:14px 16px 4px}
      .title{font-weight:500;font-size:16px;color:var(--fp-text)}
      .chips{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
      .chip{display:inline-flex;align-items:center;gap:6px;background:color-mix(in srgb,var(--primary-text-color) 7%,transparent);border-radius:999px;padding:3px 10px;font-size:var(--card-secondary-font-size,12px);color:var(--fp-text)}
      .chip i{width:7px;height:7px;border-radius:50%;background:var(--fp-muted)}
      .chip.lit i{background:var(--fp-light,var(--primary-color));box-shadow:0 0 8px var(--fp-light,var(--primary-color))}
      .chip.alert{color:var(--fp-open)} .chip.alert i{background:var(--fp-open);box-shadow:0 0 8px var(--fp-open)}
      .chip i.t{background:var(--fp-muted);box-shadow:0 0 6px color-mix(in srgb,var(--fp-muted) 70%,transparent)}.chip i.t.hot{background:var(--fp-hot);box-shadow:0 0 8px var(--fp-hot)}.chip i.t.cold{background:var(--fp-cold);box-shadow:0 0 8px var(--fp-cold)}
      .chip i.co2.good{box-shadow:0 0 8px var(--fp-co2-good)}.chip i.co2.fair{box-shadow:0 0 8px var(--fp-co2-fair)}.chip i.co2.poor{box-shadow:0 0 8px var(--fp-co2-poor)}
      .co2.good{fill:var(--fp-co2-good);background:var(--fp-co2-good)} .co2.fair{fill:var(--fp-co2-fair);background:var(--fp-co2-fair)} .co2.poor{fill:var(--fp-co2-poor);background:var(--fp-co2-poor)} .co2.tag{font-weight:600}
      .wrap{position:relative;margin:6px 10px 0}
      .scene{position:absolute;left:0;top:0;transform-origin:50% 50%;transition:transform .6s cubic-bezier(.2,.7,.2,1)}
      .scene svg,.overlay{display:block}
      .overlay{position:absolute;left:0;top:0;overflow:visible}
      .tvl{pointer-events:none}.tvl.flk{will-change:opacity,filter;animation:fptv 4.5s ease-in-out infinite,fptvh 14s ease-in-out infinite}
      @keyframes fptvh{0%,100%{filter:hue-rotate(0deg)}33%{filter:hue-rotate(40deg)}66%{filter:hue-rotate(-40deg)}}
      @keyframes fptv{0%{opacity:.8}12%{opacity:1}22%{opacity:.7}35%{opacity:.95}48%{opacity:.75}60%{opacity:1}75%{opacity:.8}88%{opacity:.95}100%{opacity:.8}}
      .tvs{stroke:var(--fp-muted);stroke-opacity:.55}.tvs.on{stroke:var(--fp-tv);stroke-opacity:1;filter:drop-shadow(0 0 3px var(--fp-tv))}
      #svg{overflow:visible}
      .lf{transition:opacity .45s ease}
      .floor{fill:var(--fp-floor)}
      .furn{fill:color-mix(in srgb,var(--primary-text-color) 3%,transparent);stroke:var(--fp-wall);stroke-width:1.2;stroke-opacity:.22;transition:fill .4s}
      .furn.active{fill:color-mix(in srgb,var(--primary-text-color) 14%,transparent)}
      .furn.line{fill:none;stroke-opacity:.35}
      .dash{stroke:var(--fp-wall);stroke-width:1.6;stroke-dasharray:7 6;stroke-opacity:.45}
      .tread{stroke:var(--fp-wall);stroke-width:1.6;stroke-opacity:.8}
      .walls{fill:var(--fp-wall)} .wside{fill:var(--fp-wallside)}
      /* only the room tap areas take touches: pulses, presence fans, doors and glyphs drawn above them let taps through (v1.2.2) */
      .overlay *{pointer-events:none}.overlay .hit{pointer-events:all}
      .hit{fill:transparent;cursor:pointer;transition:fill .2s;-webkit-tap-highlight-color:transparent}
      .hit:hover{fill:color-mix(in srgb,var(--primary-text-color) 5%,transparent)}
      .lbl{font-size:10px;letter-spacing:.08em;text-transform:uppercase;fill:var(--fp-muted);text-anchor:middle;pointer-events:none;opacity:.45;transition:opacity .3s}
      .lbl.lit{opacity:.65}
      .tmp{font-weight:400;letter-spacing:.03em;fill:var(--fp-text);text-anchor:middle;pointer-events:none;opacity:.45}
      .tmp.hot{fill:var(--fp-hot);opacity:.75} .tmp.cold{fill:var(--fp-cold);opacity:.75} .tmp.neutral{fill:var(--fp-muted);font-weight:400}
      .g-off{fill:none;stroke:var(--fp-muted);stroke-width:1.2;opacity:.55}
      .g-na{fill:none;stroke:var(--fp-muted);stroke-width:1.2;stroke-dasharray:2 2;opacity:.35}
      .g-disc{fill:var(--fp-muted);opacity:.22}
      .velux{fill:var(--fp-glass);opacity:.7} .velux.open-fill{fill:var(--fp-open);opacity:1}
      .g-dot{fill:var(--fp-muted);opacity:.5}
      .glass{stroke:var(--fp-glass)} .door{stroke:var(--fp-wall);opacity:.8} .pocket{stroke:var(--fp-muted);stroke-dasharray:4 3;opacity:.7}
      @keyframes fp-slide{from{transform:translate(var(--sx),var(--sy))}to{transform:translate(var(--ex),var(--ey))}}
      .acu-body{fill:color-mix(in srgb,var(--fp-text) 7%,var(--ha-card-background,var(--card-background-color,#1c2333)));stroke:var(--fp-muted)} .acu.off .acu-body{opacity:.7}
      .acu-vent{stroke:var(--fp-muted);opacity:.6} .acu-led{fill:var(--fp-muted);opacity:.5}
      .acu.heat .acu-body{stroke:var(--fp-hot)} .acu.cool .acu-body,.acu.dry .acu-body{stroke:var(--fp-cold)}
      .acu.heat .acu-vent,.acu.heat .acu-led{stroke:var(--fp-hot);fill:var(--fp-hot);opacity:1} .acu.cool .acu-vent,.acu.cool .acu-led,.acu.dry .acu-vent,.acu.dry .acu-led{stroke:var(--fp-cold);fill:var(--fp-cold);opacity:1}
      .acu-led{transition:opacity .4s} .acu:not(.off) .acu-led{animation:fp-led 3s ease-in-out infinite}
      .air-ln{fill:none;stroke-linecap:round;animation:fp-flow 1.9s linear infinite} .air-plume{animation:fp-breathe 4s ease-in-out infinite;transform-box:fill-box}
      .pres-dot{fill:var(--fp-motion);animation:fp-pres 3.2s ease-in-out infinite} .pres-dot.moving{animation:none}
      .pres-halo{fill:var(--fp-motion);opacity:.18;animation:fp-pres-h 3.2s ease-in-out infinite} .pres-halo.moving{opacity:.32;animation:none}
      .pres-seat{fill:color-mix(in srgb,var(--fp-motion) 16%,transparent);stroke:var(--fp-motion);animation:fp-pres 3.2s ease-in-out infinite} .pres-seat-glow{fill:none;stroke:var(--fp-motion);opacity:.35}
      .pres-arc{fill:var(--fp-motion);opacity:.3;animation:fp-pres-a 3.2s ease-in-out infinite} .pres-arc.moving{opacity:.45;animation:none}
      @keyframes fp-pres-a{0%,100%{opacity:.32}50%{opacity:.16}}
      @keyframes fp-pres{0%,100%{opacity:1}50%{opacity:.55}} @keyframes fp-pres-h{0%,100%{opacity:.22}50%{opacity:.08}}
      .air-swing{animation:fp-swing var(--sp,14s) ease-in-out infinite} @keyframes fp-swing{0%,3%,97%,100%{transform:rotate(calc(var(--sw) * -1))}47%,53%{transform:rotate(var(--sw))}}
      @keyframes fp-flow{from{stroke-dashoffset:var(--dp)}to{stroke-dashoffset:0}} @keyframes fp-breathe{0%,100%{opacity:.75}50%{opacity:1}} @keyframes fp-led{0%,100%{opacity:1}50%{opacity:.45}}
      @keyframes fp-air{0%{opacity:0}40%{opacity:.7}100%{opacity:0}} .hatch{fill:none;stroke:var(--fp-muted);stroke-width:1.2;opacity:.55}
      .xfan{fill:var(--fp-muted);opacity:.5;transform-origin:12px 12px}.xfan.on{fill:var(--fp-fan);opacity:.95;filter:drop-shadow(0 0 3px var(--fp-fan));animation:fp-xspin 1.1s linear infinite}
      .xfan-glow{fill:var(--fp-light,var(--primary-color));opacity:.14}
      @keyframes fp-xspin{to{transform:rotate(360deg)}} .hatch.ladder{stroke-width:.9;opacity:.4}
      .open{stroke:var(--fp-open)} .open-glow{stroke:var(--fp-open);opacity:.22} .leaf{transform-origin:0 0} .door-arc{fill:none;stroke:var(--fp-open);stroke-opacity:.4;stroke-dasharray:3 3} .door-arc.anim{animation:fp-fade .45s ease-in both}
      @keyframes fp-door{from{transform:rotate(var(--fa))}to{transform:rotate(var(--fb))}} @keyframes fp-fade{from{opacity:0}to{opacity:1}}
      .motion{fill:none;stroke:var(--fp-motion);stroke-width:2.2} .motion-dot{fill:var(--fp-motion);filter:drop-shadow(0 0 3px var(--fp-motion))}
      .pulse{animation:fp-pulse 2s ease-out infinite;transform-box:fill-box;transform-origin:center}
      .pulse.p2{animation-delay:-1s}
      .lp{will-change:transform}.fpmot{pointer-events:none}
      .fpmot svg{position:absolute;left:0;top:0;overflow:visible}.fpmot svg *{animation:none!important}.fpmot .pp.br{will-change:opacity;animation:fp-pres 3.2s ease-in-out infinite}
      .fpmot .xf{will-change:transform;animation:fp-xspin 1.1s linear infinite}
      @media (prefers-reduced-motion:reduce){.fpmot .pp.br,.fpmot .xf{animation:none}}.fpmot .mc{position:absolute;inset:0}.fpmot i{position:absolute;border-radius:50%;pointer-events:none}
      .fpmot .mg{background:radial-gradient(closest-side,color-mix(in srgb,var(--fp-motion) 45%,transparent),color-mix(in srgb,var(--fp-motion) 16%,transparent) 50%,transparent)}
      .fpmot .mr{box-sizing:border-box;border:2.2px solid var(--fp-motion);will-change:transform,opacity;animation:fp-pulse 2s ease-out infinite}.fpmot .mr.p2{animation-delay:-1s}
      @media (prefers-reduced-motion:reduce){.fpmot .mr{animation:none;opacity:.5}.fpmot .mr.p2{display:none}}
      @keyframes fp-pulse{0%{transform:scale(.3);opacity:1}100%{transform:scale(2.4);opacity:0}}
      .cam rect,.cam path{fill:none;stroke:var(--fp-muted);stroke-width:1.2} .cam line{stroke:var(--fp-muted);stroke-width:1.2}
      .cam{opacity:.6} .cam.na{opacity:.25}
      /* ---------- room panel ---------- */
      .pnl{position:absolute;inset:0;z-index:5;overflow:hidden;background:var(--ha-card-background,var(--card-background-color,#1c2333));color:var(--fp-text);opacity:0;transform:scale(.97);transition:opacity .22s,transform .22s;scrollbar-width:thin;font-size:var(--card-primary-font-size,14px);line-height:1.4}
      .pnl.open{opacity:1;transform:none}
      .pnl,.pnl .sheet{stroke:none} /* the plan's .open rule (open doors) would otherwise tint every icon */
      .pk{display:contents}
      ha-card.rc{background:none;border:0;box-shadow:none;overflow:visible;contain:none}
      .pnl.popup{position:relative;inset:auto;opacity:1;transform:none;overflow:visible;background:none;min-height:200px}
      .pnl.popup .pb{position:static;overflow:visible}
      /* phones: the popup already has the screen edge as its margin, so the sections can run wider (v1.4.1) */
      @media (max-width:600px){.pnl.popup section{padding-left:6px;padding-right:6px}.pnl.popup .ph{padding-left:6px;padding-right:6px}}
      .pnl.popup .pxf{position:sticky;top:10px;float:right;margin:12px 12px -48px 0;z-index:3}
      .pnl.popup .sheet{position:static;transform:none;display:none;overflow:visible;background:none}
      .pnl.popup.sheeted .sheet{display:block}.pnl.popup.sheeted .pb,.pnl.popup.sheeted .pxf{display:none}
      .pnl.popup .pconf{position:sticky;bottom:12px;left:auto;right:auto;margin:0 12px}
      .shx{display:flex;align-items:center;gap:8px;width:100%;background:none;border:0;padding:4px 0;font-family:inherit;font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted);cursor:pointer;text-align:left}
      .shx small{margin-left:auto;color:var(--fp-muted);font-size:var(--card-secondary-font-size,12px)}.shx i{display:grid;width:18px;height:18px;transition:transform .2s;color:var(--fp-muted)}.shx i svg{width:18px;height:18px}.shx.open i{transform:rotate(90deg)}
      .mvol{flex-basis:100%;display:flex;align-items:center;gap:6px;margin:6px 0 0 -6px;min-height:32px}
      .mvi{display:grid;place-items:center;width:32px;height:32px;flex:none;background:none;border:0;padding:0;color:var(--secondary-text-color,var(--fp-muted));cursor:pointer}.mvi svg{width:20px;height:20px}.mvi.muted{opacity:.6}
      .mvn{min-width:22px;text-align:right;font-size:var(--card-primary-font-size,14px);font-weight:500;font-variant-numeric:tabular-nums;color:var(--fp-text)}
      .mvol input{flex:1;-webkit-appearance:none;appearance:none;height:3px;border-radius:2px;margin:0 6px 0 0;cursor:pointer;background:linear-gradient(to right,var(--primary-color) var(--v),var(--divider-color,#ffffff26) var(--v))}
      .mvol input::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:var(--primary-color);border:0;box-shadow:0 0 0 4px color-mix(in srgb,var(--primary-color) 22%,transparent)}
      .mvol input::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:var(--primary-color);border:0;box-shadow:0 0 0 4px color-mix(in srgb,var(--primary-color) 22%,transparent)}
      .ops .mot{color:var(--purple-color,#a78bfa)}
      .mhb{position:relative;height:26px;border-radius:8px;overflow:hidden;background:color-mix(in srgb,var(--fp-text) 4%,transparent);margin-top:4px}.mhb i{position:absolute;top:0;bottom:0}
      .mht{position:relative;height:16px;margin:4px 14px 0 0;font-size:10px;color:var(--fp-muted)}.mht span{position:absolute;transform:translateX(-50%);white-space:nowrap}
      .mhl{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:12px;font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted)}.mhl span{display:flex;align-items:center;gap:6px}.mhl i{width:10px;height:10px;border-radius:3px}.mhl b{color:var(--fp-text);font-weight:500}.mhn{font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted)}
      .row.media .ib.mh{border-color:transparent;background:none;opacity:.8}.ib.mh svg{width:20px;height:20px}.ib.mh.on{color:var(--primary-color)!important;background:none;border-color:transparent;opacity:1}
      .opg{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}.cam2+.opg{margin-top:8px}
      .opt{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:12px;border:1px solid var(--divider-color,#ffffff1f);background:color-mix(in srgb,var(--fp-text) 3%,transparent);cursor:pointer;min-width:0}
      .opt .fi svg{width:20px;height:20px}.opt div{min-width:0}.opt b{display:block;font-size:13px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.opt small{display:block;font-size:11px;color:var(--fp-muted)}
      .opt.open{border-color:color-mix(in srgb,var(--fp-open) 55%,transparent);background:color-mix(in srgb,var(--fp-open) 10%,transparent)}.opt.open .fi,.opt.open small{color:var(--fp-open)}
      .opt.mot{border-color:color-mix(in srgb,var(--purple-color,#a78bfa) 55%,transparent);background:color-mix(in srgb,var(--purple-color,#a78bfa) 10%,transparent)}.opt.mot .fi,.opt.mot small{color:var(--purple-color,#a78bfa)}
      .row.media{flex-wrap:wrap}.mart{width:40px;height:40px;border-radius:8px;object-fit:cover;flex:none;background:color-mix(in srgb,var(--fp-text) 6%,transparent)}
      .yhost,.mchost{display:block;margin-top:8px}.yhost:empty{display:none}
      .mqw .mq{display:inline-block}.mqw.scroll{text-overflow:clip}.mqw.scroll .mq{animation:fpmq var(--mq-time,10s) ease-in-out infinite}
      @keyframes fpmq{0%,20%{transform:translateX(0)}50%,70%{transform:translateX(var(--mq-dist))}100%{transform:translateX(0)}}
      @media (prefers-reduced-motion:reduce){.mqw.scroll .mq{animation:none}}
      .mprog{height:2px;border-radius:2px;margin-top:6px;background:color-mix(in srgb,var(--fp-text) 10%,transparent);overflow:hidden}.mprog i{display:block;height:100%;width:0;background:var(--primary-color);border-radius:2px}
      .msc{flex-basis:100%;display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:8px;margin-top:8px}
      .mscb{aspect-ratio:2/1;border-radius:10px;border:1px solid var(--divider-color,#ffffff1f);background:color-mix(in srgb,var(--fp-text) 4%,transparent);padding:0;overflow:hidden;cursor:pointer;color:var(--fp-text);font-size:var(--card-secondary-font-size,12px)}.mscb img{width:100%;height:100%;object-fit:cover;display:block}.mscb.txt{padding:5px}.mscb.txt{font-size:11px;line-height:1.1;color:var(--fp-muted)}
      .pb{position:absolute;inset:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
      .pnl button{font:inherit;color:inherit}
      .ph{display:flex;align-items:center;gap:12px;padding:12px 12px 2px 14px}
      .pht{flex:1;min-width:0}
      .pav{width:54px;height:54px;flex:none;display:grid;place-items:center}.pav svg{width:100%;height:100%;overflow:visible}
      .pav.mdi{border-radius:50%;background:color-mix(in srgb,currentColor 15%,transparent)}.pav.mdi ha-icon{--mdc-icon-size:30px;width:30px;height:30px}
      .pav.img img{width:100%;height:100%;object-fit:cover;border-radius:50%}
      .av-pig .pg-bl{transform-origin:24px 25px;animation:fp-pg-sway 7s ease-in-out infinite}
      .av-pig .pg-hd{transform-origin:24px 25px;animation:fp-pg-nod 7s ease-in-out infinite}
      .av-pig .pg-el{transform-origin:17.5px 12px;animation:fp-pg-el 9s ease-in-out infinite}
      .av-pig .pg-er{transform-origin:30.5px 12px;animation:fp-pg-er 9s ease-in-out infinite}
      .av-pig .pg-ey{transform-box:fill-box;transform-origin:center;animation:fp-pg-blink 6s infinite}
.av-uni .un-hd{transform-origin:24px 32px;animation:fp-pg-nod 7s ease-in-out infinite}
      .av-uni .un-mb{transform-origin:24px 14px;animation:fp-un-mane 5s ease-in-out infinite}
      .av-uni .un-el{transform-origin:17px 13px;animation:fp-pg-el 9s ease-in-out infinite}
      .av-uni .un-er{transform-origin:31px 13px;animation:fp-pg-er 9s ease-in-out infinite}
      .av-uni .un-ey{transform-box:fill-box;transform-origin:center;animation:fp-pg-blink 5s infinite}
      .av-uni .un-sp path{transform-box:fill-box;transform-origin:center;animation:fp-un-tw 3.2s ease-in-out infinite;opacity:0}
      .av-uni .un-sp .s2{animation-delay:1.1s}.av-uni .un-sp .s3{animation-delay:2.1s}
      @keyframes fp-un-mane{0%,100%{transform:skewX(-2deg)}50%{transform:skewX(2deg)}}
      @keyframes fp-un-tw{0%,60%,100%{opacity:0;transform:scale(.3) rotate(0)}75%{opacity:.95;transform:scale(1) rotate(45deg)}90%{opacity:0;transform:scale(.4) rotate(90deg)}}
.av-bun .bn-bl{transform-origin:24px 25px;animation:fp-pg-sway 7s ease-in-out infinite}
      .av-bun .bn-hd{transform-origin:24px 22px;animation:fp-pg-nod 7s ease-in-out infinite}
      .av-bun .bn-er{transform-origin:27px 11.5px;animation:fp-bn-flop 8s ease-in-out infinite}
      .av-bun .bn-el{transform-origin:21.5px 11px;animation:fp-bn-twitch 11s ease-in-out infinite}
      .av-bun .bn-ey{transform-box:fill-box;transform-origin:center;animation:fp-pg-blink 5.5s infinite}
      .av-bun .bn-ns{transform-box:fill-box;transform-origin:50% 0;animation:fp-bn-nose 4s ease-in-out infinite}
      .av-bun .bn-ht{transform-origin:24px 25.5px;animation:fp-bn-beat 3.6s ease-in-out infinite}
      @keyframes fp-bn-flop{0%,70%,100%{transform:rotate(0)}76%{transform:rotate(-16deg)}82%{transform:rotate(5deg)}88%{transform:rotate(-4deg)}}
      @keyframes fp-bn-twitch{0%,30%,40%,100%{transform:rotate(0)}33%{transform:rotate(-7deg)}36%{transform:rotate(3deg)}}
      @keyframes fp-bn-nose{0%,20%,100%{transform:scale(1)}5%,15%{transform:scale(1.15,.85)}10%{transform:scale(.95,1.1)}}
      @keyframes fp-bn-beat{0%,40%,100%{transform:scale(1)}48%{transform:scale(1.12)}56%{transform:scale(1)}64%{transform:scale(1.08)}}
      .pav.still *{animation:none!important}
      @keyframes fp-pg-sway{0%,100%{transform:rotate(-2deg)}50%{transform:rotate(2deg)}}
      @keyframes fp-pg-nod{0%,100%{transform:rotate(1.5deg)}50%{transform:rotate(-1.5deg)}}
      @keyframes fp-pg-el{0%,86%,100%{transform:rotate(0)}89%{transform:rotate(-14deg)}92%{transform:rotate(4deg)}95%{transform:rotate(-6deg)}}
      @keyframes fp-pg-er{0%,40%,50%,100%{transform:rotate(0)}43%{transform:rotate(12deg)}46%{transform:rotate(-3deg)}}
      @keyframes fp-pg-blink{0%,94%,100%{transform:scaleY(1)}96%{transform:scaleY(.1)}}
      .pname{font-size:22px;font-weight:600}.psum{font-size:13px;color:var(--fp-muted)}
      .aut{font:600 22px/1 var(--paper-font-common-base_-_font-family,inherit);font-variant-numeric:tabular-nums;letter-spacing:.5px;color:var(--primary-text-color);background:none;border:0;padding:4px 10px;margin-right:6px;border-radius:10px;cursor:pointer}
      .aut:hover{background:color-mix(in srgb,var(--primary-text-color) 6%,transparent)}
      .aur.off .aut{color:var(--secondary-text-color);opacity:.6}
      .pxs{flex:none;width:36px;height:36px;align-self:flex-start}
      .pxf{position:absolute;top:12px;right:14px;z-index:3;background:color-mix(in srgb,var(--ha-card-background,var(--card-background-color,#1c2333)) 92%,transparent);box-shadow:0 2px 10px #0008;backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
      .px{flex:none;align-self:flex-start;width:36px;height:36px;border-radius:50%;border:1px solid var(--divider-color,#ffffff22);background:color-mix(in srgb,var(--ha-card-background,#1c2333) 70%,transparent);cursor:pointer;padding:8px}
      .px svg,.bk svg{width:100%;height:100%;display:block}
      .pnl section{padding:10px 14px 4px}
      .sh{display:flex;align-items:center;justify-content:space-between;margin:0 0 6px;font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted)}
      .alloff{border:1px solid var(--divider-color,#ffffff22);background:color-mix(in srgb,var(--fp-text) 4%,transparent);border-radius:99px;padding:4px 12px;font-size:var(--card-secondary-font-size,12px)!important;cursor:pointer}
      .lt{display:grid;grid-template-columns:repeat(auto-fit,minmax(68px,1fr));gap:8px}.lsh{grid-column:1/-1;font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted);margin:12px 2px 6px}.sh+.lsh,.sh+.lt:empty+.lsh{margin-top:2px}.lt:empty{display:none}.lsc{margin:8px 0 10px}.tic{display:grid;place-items:center;width:30px;height:30px;margin:0 auto 4px}.tic svg{width:22px;height:22px}
      .sfr .fi svg{width:20px;height:20px}.sfr .fi{color:var(--success-color,#4caf50)}.sfr.al .fi{color:var(--error-color,#db4437)}.sfr.al b{color:var(--error-color,#db4437)}.sfr.wn .fi{color:var(--warning-color,#ffa600)}.bblk{margin-top:8px;border:1px solid var(--divider-color,#ffffff1f);border-radius:12px;background:color-mix(in srgb,var(--fp-text) 4%,transparent);padding:0 10px 10px}.bblk .row.bin{border:0;background:none;padding:8px 0;margin:0}.bpos{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}.bp{height:34px;border-radius:10px;position:relative;border:1px solid var(--divider-color,#ffffff22);background:color-mix(in srgb,var(--fp-text) 5%,transparent);color:var(--fp-text);display:grid;place-items:center;padding:0;cursor:pointer}.bp svg{width:20px;height:20px}.bp.on{color:var(--primary-color);border-color:color-mix(in srgb,var(--primary-color) 55%,transparent);background:color-mix(in srgb,var(--primary-color) 12%,transparent)}
      .tl{position:relative;background:color-mix(in srgb,var(--fp-text) 4%,transparent);border:1px solid var(--divider-color,#ffffff1f);border-radius:12px;padding:8px 6px;text-align:center;cursor:pointer;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;overflow:hidden;transition:background .3s,border-color .3s}
      .tl.na{opacity:.5}
      .tl .tfan{display:block;width:30px;height:30px;margin:0 auto 4px;padding:3px;box-sizing:border-box;opacity:.7}.tl .tfan.on{opacity:1}.tl .tfan svg{width:24px;height:24px;margin:0}.tl .tfan.on svg{animation:fp-spin 1s linear infinite}
      .tl svg{width:30px;height:30px;display:block;margin:0 auto 4px;pointer-events:none}
      .tl b{display:block;font-size:13px;font-weight:500}.tl small{display:block;font-size:11px;color:var(--fp-muted)}
      .tl .df{position:absolute;left:0;bottom:0;height:3px;width:0;background:var(--tc,var(--primary-color));opacity:0}
      .tl.dimming .df{opacity:.9}
      .cvt{position:absolute;top:2px;right:2px;width:26px;height:26px;border:0;background:none;color:var(--fp-muted);cursor:pointer;padding:6px}
      .cvt.wn{color:var(--warning-color,#ffa600)}
      .cvt svg,.cv svg{width:100%;height:100%;display:block;margin:0}
      .warn{display:block;font-size:11px;color:var(--warning-color,#e8a33c)}
      .chips2{display:flex;gap:8px;flex-wrap:wrap}
      .chip2{border:1px solid var(--divider-color,#ffffff22);background:color-mix(in srgb,var(--fp-text) 4%,transparent);border-radius:99px;padding:6px 12px;font-size:var(--card-secondary-font-size,12px)!important;cursor:pointer;display:flex;gap:6px;align-items:center}
      .chip2.on{color:var(--fp-text)!important;border-color:color-mix(in srgb,var(--primary-color) 55%,transparent);background:color-mix(in srgb,var(--primary-color) 12%,transparent)}.chip2 .dot{width:7px;height:7px;border-radius:50%;background:var(--primary-color)}
      .air{display:grid;gap:8px}
      .stat{background:color-mix(in srgb,var(--fp-text) 4%,transparent);border:1px solid var(--divider-color,#ffffff1f);border-radius:12px;padding:8px 8px 4px;cursor:pointer}
      .stat small{display:block;font-size:11px;color:var(--fp-muted)}.stat b{font-size:16px;font-weight:600;white-space:nowrap}
      .spk{width:100%;height:28px;display:block}
      .stat.mg{position:relative;padding:12px 14px 0;overflow:hidden;display:flex;flex-direction:column;min-height:104px;border-radius:14px}
      .mgt{display:flex;align-items:flex-start;justify-content:space-between;gap:6px}.mgv{font-size:26px;font-weight:300;line-height:1.1;white-space:nowrap;color:var(--fp-text)}.mgv small{display:inline;font-size:13px;color:var(--fp-muted);margin-left:3px;font-weight:400}
      .mgv{min-width:0;overflow:hidden;text-overflow:clip}.n3 .stat.mg{padding:10px 10px 0}.n3 .mgv{font-size:21px}.n3 .mgv small{font-size:11px;margin-left:2px}.n3 .mgt i,.n3 .mgt i svg{width:20px;height:20px}.n3 .spk.mgg{margin:auto -10px 0;width:calc(100% + 20px)}
      .mgt i{display:grid;width:24px;height:24px;flex:none;margin-top:2px}.mgt i svg{width:24px;height:24px}.mgs{display:block;font-size:11px;margin-top:2px}
      .spk.mgg{height:46px;margin:auto -14px 0;width:calc(100% + 28px)}
      .row{display:flex;align-items:center;gap:8px;background:color-mix(in srgb,var(--fp-text) 4%,transparent);border:1px solid var(--divider-color,#ffffff1f);border-radius:12px;padding:8px 10px;margin-top:8px}
      .row.tap{cursor:pointer}
      /* standard: anything that does something on tap shows the hand (v1.5.2) */
      .pnl [data-a],.pnl [role=button],.pnl button{cursor:pointer}
      .row .n{flex:1;min-width:0}.row .n b{display:block;font-size:var(--card-primary-font-size,14px);font-weight:500}.row .n small{display:block;font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .lnk{text-decoration:underline dotted;cursor:pointer}
      .ib{position:relative;width:34px;height:34px;flex:none;border-radius:10px;border:1px solid var(--divider-color,#ffffff22);background:color-mix(in srgb,var(--fp-text) 5%,transparent);cursor:pointer;display:grid;place-items:center;padding:0;font-size:16px!important}
      .ib svg{width:15px;height:15px}.ib::after,.tm::after,.bp::after,.bk::after{content:"";position:absolute;inset:-5px}.ib.on{color:var(--fp-text)!important;border-color:color-mix(in srgb,var(--primary-color) 55%,transparent);background:color-mix(in srgb,var(--primary-color) 12%,transparent)}
      .ib.fb,.bp.fb{color:var(--fp-text)!important;border-color:color-mix(in srgb,var(--primary-color) 55%,transparent);background:color-mix(in srgb,var(--primary-color) 12%,transparent);transition:background .08s,border-color .08s,color .08s}
      /* lights up fast, fades out slowly */
      .ib[data-a=cover],.ib[data-a=my],.bp[data-a=cpos]{transition:background .4s ease-out,border-color .4s ease-out,color .4s ease-out}
      .ib.err,.bp.err{color:var(--error-color,#db4437)!important;border-color:var(--error-color,#db4437);background:color-mix(in srgb,var(--error-color,#db4437) 14%,transparent)}.ib.txt{width:auto;padding:0 9px;font-size:var(--card-secondary-font-size,12px)!important}
      .ib.big{width:52px;height:52px;border-radius:50%;font-size:22px!important}
      .cv{width:26px;height:34px;border:0;background:none;color:var(--fp-muted);cursor:pointer;padding:8px 4px;flex:none}
      .fi{width:34px;height:34px;flex:none;border-radius:10px;display:grid;place-items:center;color:var(--fp-muted);background:color-mix(in srgb,var(--fp-text) 5%,transparent)}
      .fi svg{width:20px;height:20px}.fi.heat{color:var(--fp-hot)}.fi.cool{color:var(--fp-cold)}.fi.fano{color:var(--fp-fan)}
      .fan{flex-wrap:wrap}.fan.on .fi{color:var(--fp-fan)}
      .fan.on .spin svg{animation:fp-spin var(--spin,1s) linear infinite}
      @keyframes fp-spin{to{transform:rotate(360deg)}}
      .fx{display:flex;width:100%;align-items:center;gap:8px;margin-top:6px}.fx2{justify-content:center;margin-top:8px}.fx2 .gap{width:6px}
      .spd{flex:1;height:6px;border-radius:9px;background:color-mix(in srgb,var(--fp-text) 10%,transparent);overflow:hidden}.spd i{display:block;height:100%;background:var(--primary-color);border-radius:9px;transition:width .2s}
      .seg{display:inline-flex;border:1px solid var(--divider-color,#ffffff22);border-radius:10px;overflow:hidden}
      .seg button{background:none;border:0;color:var(--fp-muted)!important;font-size:var(--card-secondary-font-size,12px)!important;padding:7px 9px;cursor:pointer}
      .seg button.on{background:color-mix(in srgb,var(--primary-color) 12%,transparent);color:var(--fp-text)!important}
      .tm{position:relative;display:flex;align-items:center;gap:5px;height:34px;border-radius:10px;border:1px solid var(--divider-color,#ffffff22);background:color-mix(in srgb,var(--fp-text) 5%,transparent);font-size:var(--card-secondary-font-size,12px)!important;padding:0 10px;cursor:pointer;min-width:82px}
      .tm svg{width:15px;height:15px}.tm.on{color:var(--fp-text)!important;border-color:color-mix(in srgb,var(--primary-color) 55%,transparent);background:color-mix(in srgb,var(--primary-color) 12%,transparent)}
      .tm.run{color:var(--warning-color,#ffa600)!important;border-color:color-mix(in srgb,var(--warning-color,#ffa600) 55%,transparent);background:color-mix(in srgb,var(--warning-color,#ffa600) 12%,transparent)}.tm .tmc{font-variant-numeric:tabular-nums}
      .tmh{transform-origin:8px 9px;transform-box:view-box}
      @media (prefers-reduced-motion:reduce){.tmh{animation:none}}
      .sw{width:44px;height:26px;flex:none;border-radius:99px;background:color-mix(in srgb,var(--fp-text) 12%,transparent);position:relative;border:0;cursor:pointer;padding:0}
      .sw::after{content:"";position:absolute;top:4px;left:4px;width:18px;height:18px;border-radius:50%;background:var(--fp-muted);transition:left .2s}
      .sw.on{background:color-mix(in srgb,var(--primary-color) 40%,transparent)}.sw.on::after{left:22px;background:var(--primary-color)}
      .cam2{border-radius:12px;overflow:hidden;border:1px solid var(--divider-color,#ffffff1f);min-height:60px}
      .cam2 ha-card{border:0;border-radius:0;box-shadow:none}
      .ops{margin-top:6px;font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted)}.ops .open{color:var(--fp-open)}
      .sheet{position:absolute;inset:0;z-index:6;background:var(--ha-card-background,var(--card-background-color,#1c2333));transform:translateY(100%);transition:transform .28s cubic-bezier(.2,.8,.2,1);overflow-y:auto;overscroll-behavior:contain}
      .sheet.open{transform:none}
      .shd{display:flex;align-items:center;gap:10px;padding:12px 12px 6px}
      .sht{flex:1}.sht b{display:block;font-size:18px;font-weight:600}.sht small{font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted)}
      .bk{position:relative;width:34px;height:34px;border-radius:50%;border:1px solid var(--divider-color,#ffffff22);background:color-mix(in srgb,var(--fp-text) 5%,transparent);cursor:pointer;padding:8px;flex:none}
      .sb{padding:4px 14px 16px}.sb>p{margin:12px 0 6px;font-size:var(--card-secondary-font-size,12px);color:var(--fp-muted)}.sb>p.warn{color:var(--warning-color,#e8a33c)}
      .pnl input[type=range]{pointer-events:none} /* driven by fpGuard: grab the dot to change it */
      .sb input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:44px;background:transparent;margin:0}
      .sb input[type=range]::-webkit-slider-runnable-track{height:40px;border-radius:12px;background:var(--trk,color-mix(in srgb,var(--fp-text) 10%,transparent))}
      .sb input[type=range]::-moz-range-track{height:40px;border-radius:12px;background:var(--trk,color-mix(in srgb,var(--fp-text) 10%,transparent))}
      .sb input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:10px;height:40px;border-radius:6px;background:#fff;box-shadow:0 0 0 3px #0004}
      .sb input[type=range]::-moz-range-thumb{width:10px;height:40px;border-radius:6px;background:#fff;border:0}
      .sw8{display:grid;grid-template-columns:repeat(8,minmax(0,1fr));gap:8px}.sw8 button{aspect-ratio:1;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}
      .pg{display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:8px}
      .pg button{display:flex;flex-direction:column;justify-content:flex-start;align-items:stretch;border:1px solid var(--divider-color,#ffffff22);border-radius:12px;background:color-mix(in srgb,var(--fp-text) 4%,transparent);font-size:var(--card-secondary-font-size,12px)!important;padding:0 4px 8px;cursor:pointer;overflow:hidden;text-align:center}
      .pg button i{display:block;height:24px;margin:0 -4px 6px}
      .pg button i.pim img,.tpi img{display:block;width:100%;height:100%;object-fit:fill}
      .tpi{display:block;width:30px;height:9px;margin:15px auto 10px;border-radius:3px;overflow:hidden;pointer-events:none;background:color-mix(in srgb,var(--fp-text) 6%,transparent)}
      .pg button i.pim{background:color-mix(in srgb,var(--fp-text) 6%,transparent)}.pg button.on{color:var(--fp-text)!important;border-color:color-mix(in srgb,var(--primary-color) 55%,transparent);background:color-mix(in srgb,var(--primary-color) 12%,transparent)}
      .tgt{display:flex;align-items:center;justify-content:center;gap:22px;margin:38px 0 4px}.tgt b{font-size:46px;font-weight:600;line-height:1;display:block}.tgt small{display:block;text-align:center;color:var(--fp-muted);font-size:var(--card-secondary-font-size,12px)}
      .dialw{display:flex;align-items:center;justify-content:center;gap:4px;margin:2px 0 0}.dial{width:210px;max-width:60%}.dial .dt{font-size:34px;font-weight:600;fill:var(--fp-text)}.dial .ds{font-size:10.5px;fill:var(--fp-muted)}
      .chips2.cc{justify-content:center;margin:2px 0 14px}.cic{display:inline-grid;width:16px;height:16px}.cic svg{width:16px;height:16px}
      .hst{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:8px;margin:4px 0 12px}.hst div{display:flex;align-items:center;gap:8px;border:1px solid var(--divider-color,#ffffff1f);border-radius:12px;padding:8px}.hst i{display:grid;place-items:center;width:32px;height:32px;border-radius:9px;color:var(--fp-muted);flex:none}.hst i svg{width:20px;height:20px}.hst small{display:block;font-size:10.5px;color:var(--fp-muted)}.hst b{font-size:15px;font-weight:600}.hst.n4{gap:6px}.hst.n4 div{gap:6px;padding:8px 6px}.hst.n4 i{width:26px;height:26px;border-radius:8px}.hst.n4 i svg{width:17px;height:17px}.hst.n4 b{font-size:14px;white-space:nowrap}.hst em{font-style:normal;font-size:11px;font-weight:400;margin-left:2px;color:var(--fp-muted)}
      .hg2{width:100%;height:auto;display:block;font-size:8.5px;fill:var(--fp-muted)}.hg2 .gl{stroke:var(--fp-text);stroke-opacity:.06}
      .hlg{display:flex;gap:14px;flex-wrap:wrap;font-size:11.5px;color:var(--fp-muted);margin:6px 0 4px}.hlg span{display:flex;align-items:center;gap:6px}.hlg i{width:12px;height:3px;border-radius:2px;display:inline-block}.hlg i.dash{border-top:1.5px dashed var(--fp-muted);height:0}
      .ctr{text-align:center}.hg{width:100%;height:70px;display:block}.note{font-size:11px!important;margin-top:4px!important}
      .pconf{position:absolute;left:12px;right:12px;bottom:12px;z-index:8;display:flex;align-items:center;gap:8px;background:var(--ha-card-background,#1c2333);border:1px solid var(--primary-color);border-radius:14px;padding:10px 12px;box-shadow:0 8px 24px #0006}
      .pconf[hidden],.pnl[hidden]{display:none}.pconf.dng{border-color:var(--error-color,#db4437)}.pconf.dng .yes{background:var(--error-color,#db4437);border-color:var(--error-color,#db4437)}
      .pconf span{flex:1;font-size:13px}.pconf button{border:1px solid var(--divider-color,#ffffff22);background:none;border-radius:10px;padding:6px 12px;cursor:pointer}.pconf .yes{background:var(--primary-color);color:var(--text-primary-color,#fff)!important;border-color:var(--primary-color)}
      @media (prefers-reduced-motion:reduce){.av-pig *,.av-uni *,.av-bun *{animation:none!important}.fan.on .spin svg{animation:none}.sheet,.pnl{transition:none}}
    `;
  }
}


// ---------- room panel (v0.7.0) ----------
// A room with `panel:` in its config opens this full-card overlay when tapped, instead of more-info.
// Everything in it comes from YAML (see README "Room panel"), so entities can be changed without touching the code.
// Update a live element to match new HTML in place: keeps unchanged nodes (and their listeners, images,
// animations), changes only attributes/text that differ. Full innerHTML swaps blinked on Android WebView.
// Nodes marked data-keep (the camera host) keep their children.
function fpMorph(live, html) {
  const t = document.createElement("template"); t.innerHTML = html;
  fpMorphKids(live, t.content);
}
function fpMorphKids(o, n) {
  const a = [...o.childNodes], b = [...n.childNodes];
  b.forEach((nn, i) => {
    const oo = a[i];
    if (!oo) return o.appendChild(nn);
    if (oo.nodeType !== nn.nodeType || oo.nodeName !== nn.nodeName ||
      (nn.nodeType === 1 && (oo.id !== nn.id || oo.getAttribute("data-a") !== nn.getAttribute("data-a") || oo.getAttribute("data-i") !== nn.getAttribute("data-i")))) return o.replaceChild(nn, oo);
    if (nn.nodeType !== 1) { if (oo.nodeValue !== nn.nodeValue) oo.nodeValue = nn.nodeValue; return; }
    if (oo.isEqualNode(nn)) return;
    for (const at of [...oo.attributes]) if (!nn.hasAttribute(at.name)) oo.removeAttribute(at.name);
    for (const at of nn.attributes) if (oo.getAttribute(at.name) !== at.value) oo.setAttribute(at.name, at.value);
    if (oo.localName === "input" && nn.hasAttribute("value") && oo.value !== nn.getAttribute("value")) oo.value = nn.getAttribute("value");
    if (oo.hasAttribute("data-keep")) return;
    fpMorphKids(oo, nn);
  });
  for (let i = a.length - 1; i >= b.length; i--) a[i].remove();
}
const FP_POP_OPEN = { n: 0 }; // room popups open on this page: the plans under them pause
const FP_HCACHE = {}; // room panel history per entity ("<hours>:<entity_id>" -> {at, pts}), kept across popup opens and shared by every card
const FP_HFRESH = 600000;
// history for every room's graphs, fetched in one call shortly after a plan card loads (and every 10 min while it's shown),
// so a popup's graphs draw on the first open too
// blind position glyph: a frame (pelmet + two sides) with slats filling the share that's shut, 100 = open (empty), 0 = shut (full)
function fpShutter(pos) {
  const shut = Math.max(0, Math.min(1, 1 - pos / 100)), n = Math.round(shut * 5);
  let s = '<svg viewBox="0 0 24 24"><path d="M3 4.5h18M5 4.5V19M19 4.5V19M3 19.5h18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>';
  for (let i = 0; i < n; i++) s += `<rect x="7.5" y="${6.6 + i * 2.5}" width="9" height="1.6" rx=".4" fill="currentColor"/>`;
  return s + "</svg>";
}
function fpAirIds(room) {
  if (!room.panel || room.panel.air === false) return [];
  const a = { temperature: room.temperature, humidity: room.humidity, co2: room.co2, ...(typeof room.panel.air === "object" ? room.panel.air : {}) };
  return [a.temperature, a.humidity, a.co2].flat().map((x) => typeof x === "string" ? x : x && x.entity).filter(Boolean);
}
async function fpPrefetchHist(hass, rooms) {
  const by = {};
  for (const r of rooms) { const hrs = r.panel?.air?.hours ?? 6; for (const id of fpAirIds(r)) { const k = `${hrs}:${id}`; if (!FP_HCACHE[k] || Date.now() - FP_HCACHE[k].at > FP_HFRESH) (by[hrs] = by[hrs] || new Set()).add(id); } }
  for (const [hrs, set] of Object.entries(by)) {
    const ids = [...set];
    try {
      const r = await hass.callWS({ type: "history/history_during_period", start_time: new Date(Date.now() - hrs * 3600e3).toISOString(), entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false });
      const at = Date.now();
      for (const id of ids) FP_HCACHE[`${hrs}:${id}`] = { at, pts: (r[id] || []).map((p) => [p.lu * 1000, parseFloat(p.s)]).filter((p) => isFinite(p[1])) };
    } catch (e) { console.warn("floorplan-card: history prefetch failed", e); }
  }
}
const fpMMSS = (s) => `${Math.floor(s / 60)}`.padStart(2, "0") + ":" + `${s % 60}`.padStart(2, "0");
const fpEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const FP_IC = {
  air: '<svg viewBox="0 0 24 24"><path d="M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  therm2: '<svg viewBox="0 0 24 24"><path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="17" r="1.6" fill="currentColor"/></svg>',
  stat: '<svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  drop: '<svg viewBox="0 0 24 24"><path d="M12 4c3 4 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0C6.5 11 9 8 12 4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  flame: '<svg viewBox="0 0 24 24"><path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2.5 1.5-4 2.5-5 0 2 1 3 2 3 0-3-1-5.5.5-8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hist: '<svg viewBox="0 0 24 24"><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4v4h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // security tiles (v1.0.7): closed / open pairs
  door: '<svg viewBox="0 0 24 24"><path d="M6 21V4h12v17M4 21h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="15" cy="12.5" r="1" fill="currentColor"/></svg>',
  door_o: '<svg viewBox="0 0 24 24"><path d="M6 21V4h12v17M4 21h16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity=".45"/><path d="M6 4l7 2.5V21L6 21z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="11" cy="13" r="1" fill="currentColor"/></svg>',
  window: '<svg viewBox="0 0 24 24"><rect x="4.5" y="4" width="15" height="16" rx="1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 4v16M4.5 12h15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  window_o: '<svg viewBox="0 0 24 24"><rect x="4.5" y="4" width="15" height="16" rx="1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" opacity=".45"/><path d="M12 4l6 3v15l-6-2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  motion: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="2" fill="currentColor"/><path d="M8.5 9.5a5 5 0 0 0 0 7M15.5 9.5a5 5 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  motion_o: '<svg viewBox="0 0 24 24"><circle cx="12" cy="13" r="2" fill="currentColor"/><path d="M8.5 9.5a5 5 0 0 0 0 7M15.5 9.5a5 5 0 0 1 0 7M5.5 6.5a9 9 0 0 0 0 13M18.5 6.5a9 9 0 0 1 0 13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hatch: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><rect x="7.5" y="7.5" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  hatch_o: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 16.5h9M9 16.5V9M15 16.5V9M9 13h6M9 10.5h6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  volx: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  vol: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  up: '<svg viewBox="0 0 16 16"><path d="M3 10l5-5 5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  dn: '<svg viewBox="0 0 16 16"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  stop: '<svg viewBox="0 0 14 14"><rect x="2.5" y="2.5" width="9" height="9" rx="2" fill="currentColor"/></svg>',
  play: '<svg viewBox="0 0 14 14"><path d="M3.5 2l8 5-8 5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 14 14"><rect x="3" y="2" width="3" height="10" rx="1" fill="currentColor"/><rect x="8" y="2" width="3" height="10" rx="1" fill="currentColor"/></svg>',
  timerRun: '<svg viewBox="0 0 16 16"><circle cx="8" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.5 1.8h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path class="tmh" d="M8 9V6.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  timer: '<svg viewBox="0 0 16 16"><circle cx="8" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 9V6.2M6.5 1.8h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  power: '<svg viewBox="0 0 16 16"><path d="M8 2v6M4.6 4.3a5 5 0 1 0 6.8 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  tune: '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="15" cy="7" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9" cy="17" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  plug: '<svg viewBox="0 0 24 24"><path d="M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0zM12 16v5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  alarm: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 8v5M12 16v.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  fan: '<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="12" cy="12" r="2"/><path d="M12 10c-1-4 0-7 3-7s3 4-1 7z"/><path d="M12 10c-1-4 0-7 3-7s3 4-1 7z" transform="rotate(120 12 12)"/><path d="M12 10c-1-4 0-7 3-7s3 4-1 7z" transform="rotate(240 12 12)"/></g></svg>',
  therm: '<svg viewBox="0 0 24 24"><path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="17" r="1.8" fill="var(--fp-hot)"/></svg>',
  snow: '<svg viewBox="0 0 24 24"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5M4.6 10.6l3.4-.9-.9-3.4M19.4 13.4l-3.4.9.9 3.4M4.6 13.4l3.4.9-.9 3.4M19.4 10.6l-3.4-.9.9-3.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  chev: '<svg viewBox="0 0 16 16"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// chart helpers: time-weighted resample + light smoothing, drawn as a monotone cubic (no overshoot)
function fpResample(d, t0, t1, n, passes = 1) {
  // d: [[t, v]] sorted, step-held between samples
  const out = [], w = (t1 - t0) / n; let j = 0;
  for (let i = 0; i < n; i++) {
    const a = t0 + i * w, b = a + w; let s = 0, tw = 0;
    while (j < d.length - 1 && d[j + 1][0] <= a) j++;
    for (let k = j; k < d.length && d[k][0] < b; k++) {
      const st = Math.max(a, d[k][0]), en = Math.min(b, k + 1 < d.length ? d[k + 1][0] : t1);
      if (en > st && isFinite(d[k][1])) { s += d[k][1] * (en - st); tw += en - st; }
    }
    out.push(tw ? [a + w / 2, s / tw] : null);
  }
  const f = out.filter(Boolean);
  // 3-point smoothing to take the edge off 0.1-step sensor jumps
  let g = f;
  for (let q = 0; q < passes; q++) g = g.map((p, i) => [p[0], i && i < g.length - 1 ? (g[i - 1][1] + 2 * p[1] + g[i + 1][1]) / 4 : p[1]]);
  return g;
}
function fpCurve(P) {
  // P: [[x, y]] -> SVG path, Fritsch-Carlson monotone cubic
  const n = P.length; if (!n) return ""; if (n < 3) return "M" + P.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" L");
  const dx = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = P[i + 1][0] - P[i][0]; m[i] = (P[i + 1][1] - P[i][1]) / (dx[i] || 1); }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / m[i - 1] + (dx[i] + 2 * dx[i - 1]) / m[i]);
  let s = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) { const h = dx[i] / 3; s += ` C${(P[i][0] + h).toFixed(1)},${(P[i][1] + h * t[i]).toFixed(1)} ${(P[i + 1][0] - h).toFixed(1)},${(P[i + 1][1] - h * t[i + 1]).toFixed(1)} ${P[i + 1][0].toFixed(1)},${P[i + 1][1].toFixed(1)}`; }
  return s;
}

// built-in room avatars: an original piglet comforter (blanket colour from `icon_color`)
const FP_AVATARS = {
  bunny: (bl = "#f7c6d3", fur = "#fbf8f6") => `<svg viewBox="0 0 48 48" class="av-bun">
 <g class="bn-bl"><path d="M24 25 C27 27 33 30 41.5 33 C36 37 29 42 24 46.5 C19 42 12 37 6.5 33 C15 30 21 27 24 25Z" fill="${bl}"/>
 <path d="M24 25 C22.5 30 21 35 19.5 40 M24 25 C25.5 30 28 34 31 37.5" stroke="#fff" stroke-opacity=".28" stroke-width=".8" fill="none" stroke-linecap="round"/></g>
 <ellipse cx="19.3" cy="27.8" rx="2.4" ry="1.8" fill="${fur}"/><ellipse cx="28.7" cy="27.8" rx="2.4" ry="1.8" fill="${fur}"/>
 <path d="M17.5 24 C17.5 20 20 18.5 24 18.5 C28 18.5 30.5 20 30.5 24 C30.5 27.5 28 29 24 29 C20 29 17.5 27.5 17.5 24Z" fill="${fur}"/>
 <g class="bn-ht"><path d="M24 27.6 C21.4 26 20.6 24.4 21.6 23.3 C22.4 22.5 23.5 22.9 24 23.7 C24.5 22.9 25.6 22.5 26.4 23.3 C27.4 24.4 26.6 26 24 27.6Z" fill="#f08fab"/></g>
 <ellipse cx="20.4" cy="24.6" rx="1.9" ry="1.5" fill="${fur}"/><ellipse cx="27.6" cy="24.6" rx="1.9" ry="1.5" fill="${fur}"/>
 <g class="bn-hd">
  <g class="bn-el"><path d="M20.2 11 C18.6 6 18.8 1.6 20.6 1.4 C22.4 1.2 23 6 22.6 10.8Z" fill="${fur}"/><path d="M20.7 9.6 C19.9 6.4 20 3.4 20.9 3.3 C21.8 3.2 22 6.2 21.8 9.4Z" fill="#f5b3c6"/></g>
  <g class="bn-er"><path d="M26 10.6 C28 7.6 31.4 5.6 33 6.6 C34.4 7.6 31.8 10.6 28.2 12.4Z" fill="${fur}"/><path d="M27 10.6 C28.8 8.6 31 7.4 31.8 7.9 C32.4 8.5 30.6 10.4 28 11.6Z" fill="#f5b3c6"/></g>
  <ellipse cx="24" cy="14.6" rx="6.6" ry="6" fill="${fur}"/>
  <ellipse class="bn-ey" cx="21.4" cy="13.8" rx=".8" ry=".95" fill="#6d7480"/><ellipse class="bn-ey" cx="26.6" cy="13.8" rx=".8" ry=".95" fill="#6d7480"/>
  <g class="bn-ns"><path d="M23.1 16.2 L24.9 16.2 L24 17.2Z" fill="#ec8fa9"/><path d="M24 17.2 V18.2 M24 18.2 C23.4 18.9 22.6 18.9 22.3 18.4 M24 18.2 C24.6 18.9 25.4 18.9 25.7 18.4" stroke="#ec8fa9" stroke-width=".55" fill="none" stroke-linecap="round"/></g>
  <circle cx="19.6" cy="16.6" r="1.2" fill="#f59ac0" opacity=".35"/><circle cx="28.4" cy="16.6" r="1.2" fill="#f59ac0" opacity=".35"/>
 </g></svg>`,
  unicorn: (mane = "#c9a3e8", coat = "#fbf7ff") => `<svg viewBox="0 0 48 48" class="av-uni">
 <g class="un-mb"><path d="M15 13 C9 15 7 22 9 28 C10 32 8 36 5.5 38 C10 39 14 36 15.5 32 C14 27 14.5 20 18 16Z" fill="${mane}"/>
 <path d="M33 13 C39 15 41 22 39 28 C38 32 40 36 42.5 38 C38 39 34 36 32.5 32 C34 27 33.5 20 30 16Z" fill="${mane}" opacity=".85"/></g>
 <path d="M16 44 C16 36 19 32 24 32 C29 32 32 36 32 44Z" fill="${coat}"/>
 <g class="un-hd">
  <g class="un-el"><path d="M16.5 14 L14.5 6.5 L20.5 11Z" fill="${coat}"/><path d="M16.8 12.4 L15.7 8.4 L19 10.9Z" fill="#f3b6c9"/></g>
  <g class="un-er"><path d="M31.5 14 L33.5 6.5 L27.5 11Z" fill="${coat}"/><path d="M31.2 12.4 L32.3 8.4 L29 10.9Z" fill="#f3b6c9"/></g>
  <ellipse cx="24" cy="21" rx="9.2" ry="9.6" fill="${coat}"/>
  <path d="M24 2.5 L26.2 12.5 L21.8 12.5Z" fill="#f6cf6b"/>
  <g stroke="#e0a93a" stroke-width=".7" stroke-linecap="round"><path d="M22.6 10 L25.6 8.8"/><path d="M23.1 7.4 L25 6.6"/></g>
  <path d="M19 12.5 C21 9.5 27 9.5 29 12.5 C27 12 25.5 14 24 15.5 C22.5 14 21 12 19 12.5Z" fill="${mane}"/>
  <ellipse cx="24" cy="26.3" rx="5.6" ry="3.6" fill="#efe4f6"/>
  <ellipse cx="22.2" cy="26.4" rx=".45" ry=".65" fill="#b893b8"/><ellipse cx="25.8" cy="26.4" rx=".45" ry=".65" fill="#b893b8"/>
  <ellipse class="un-ey" cx="20.3" cy="20.4" rx="1" ry="1.25" fill="#3b2a3a"/><ellipse class="un-ey" cx="27.7" cy="20.4" rx="1" ry="1.25" fill="#3b2a3a"/>
  <circle cx="17.8" cy="23.6" r="1.4" fill="#f59ac0" opacity=".45"/><circle cx="30.2" cy="23.6" r="1.4" fill="#f59ac0" opacity=".45"/>
 </g>
 <g class="un-sp" fill="#fff"><path class="s1" d="M36 5 l.7 1.8 1.8.7 -1.8.7 -.7 1.8 -.7-1.8 -1.8-.7 1.8-.7Z"/><path class="s2" d="M11 7 l.5 1.3 1.3.5 -1.3.5 -.5 1.3 -.5-1.3 -1.3-.5 1.3-.5Z"/><path class="s3" d="M40 14 l.45 1.1 1.1.45 -1.1.45 -.45 1.1 -.45-1.1 -1.1-.45 1.1-.45Z"/></g>
</svg>`,
  piglet: (bl = "#8cc5a8", skin = "#f6c9bd") => `<svg viewBox="0 0 48 48" class="av-pig">
 <g class="pg-bl"><path d="M24 24 C30 24 35 30 38 37 C39.5 40 41 41.5 42.5 42.2 C38 44.5 10 44.5 5.5 42.2 C7 41.5 8.5 40 10 37 C13 30 18 24 24 24Z" fill="${bl}"/>
 <g stroke="#fff" stroke-opacity=".22" stroke-width=".9" stroke-linecap="round" fill="none"><path d="M17.5 30.5h13"/><path d="M14.5 34h19"/><path d="M12 37.5h24"/><path d="M9.5 41h29"/></g>
 <circle cx="5" cy="42" r="2.6" fill="${skin}"/><circle cx="3.3" cy="40.6" r="1.3" fill="${skin}"/><circle cx="3.6" cy="43.6" r="1.2" fill="${skin}"/>
 <circle cx="43" cy="42" r="2.6" fill="${skin}"/><circle cx="44.7" cy="40.6" r="1.3" fill="${skin}"/><circle cx="44.4" cy="43.6" r="1.2" fill="${skin}"/>
 <circle cx="34" cy="38.5" r="2.4" fill="#fff" fill-opacity=".85"/><circle cx="34" cy="38.5" r="1.1" fill="${bl}"/></g>
 <ellipse cx="15.2" cy="27.2" rx="3.6" ry="2.2" transform="rotate(-28 15.2 27.2)" fill="${skin}"/><ellipse cx="32.8" cy="27.2" rx="3.6" ry="2.2" transform="rotate(28 32.8 27.2)" fill="${skin}"/>
 <g class="pg-hd"><g class="pg-el"><path d="M18.5 12.5 L13 4.5 L21.5 9.5Z" fill="${skin}"/><path d="M18 11 L15 6.6 L19.8 9.6Z" fill="#e99a92"/></g>
 <g class="pg-er"><path d="M29.5 12.5 L35 4.5 L26.5 9.5Z" fill="${skin}"/><path d="M30 11 L33 6.6 L28.2 9.6Z" fill="#e99a92"/></g>
 <ellipse cx="24" cy="17" rx="8.4" ry="8" fill="${skin}"/><ellipse cx="24" cy="20.2" rx="3.6" ry="2.6" fill="#ec9f97"/>
 <ellipse cx="22.6" cy="20.2" rx=".6" ry=".9" fill="#b85c5a"/><ellipse cx="25.4" cy="20.2" rx=".6" ry=".9" fill="#b85c5a"/>
 <ellipse class="pg-ey" cx="20.6" cy="15.6" rx=".95" ry="1.15" fill="#3b2a2a"/><ellipse class="pg-ey" cx="27.4" cy="15.6" rx=".95" ry="1.15" fill="#3b2a2a"/>
 <circle cx="18.4" cy="19" r="1.4" fill="#f08f8f" opacity=".45"/><circle cx="29.6" cy="19" r="1.4" fill="#f08f8f" opacity=".45"/></g></svg>`,
};

Object.assign(FloorplanCard.prototype, {
  // ----- room panel as a browser_mod popup (v0.9.0, the default) -----
  _pPopup(r) {
    if (!customElements.get("browser-mod-popup") && !window.browser_mod) return false; // no browser_mod: fall back to the in-card panel
    const C = this._config, lit = new Set((r.panel.lights || []).map((l) => l.entity));
    const fixtures = (C.fixtures || []).filter((f) => lit.has(f.entity) || (f.channels || []).some((x) => lit.has(x.entity))).map(({ type, entity, channels }) => ({ type, entity, ...(channels ? { channels } : {}) }));
    const keep = {}; ["night_from", "night_to", "co2_warn", "co2_alert"].forEach((k) => C[k] != null && (keep[k] = C[k]));
    const room = { name: r.name || r.id, temperature: r.temperature, humidity: r.humidity, co2: r.co2, neutral: r.neutral, panel: r.panel };
    const data = { tag: "floorplan-room", dismissable: true, content: { type: "custom:floorplan-room-card", room_id: r.id, room, fixtures, ...keep }, ...(C.popup || {}), ...(r.popup || {}) };
    this.dispatchEvent(new CustomEvent("ll-custom", { bubbles: true, composed: true, detail: { browser_mod: { service: "browser_mod.popup", data } } }));
    return true;
  },
  _pAvatar(p) {
    const ic = p.icon; if (!ic) return "";
    const anim = p.icon_animation === false ? " still" : "";
    if (FP_AVATARS[ic]) return `<div class="pav${anim}">${FP_AVATARS[ic](p.icon_color || undefined, p.icon_skin || undefined)}</div>`;
    if (/^[a-z]+:/.test(ic) && !/^https?:/.test(ic)) return `<div class="pav mdi" style="color:${fpEsc(p.icon_color || "var(--primary-color)")}"><ha-icon icon="${fpEsc(ic)}"></ha-icon></div>`;
    return `<div class="pav img"><img src="${fpEsc(ic)}" alt=""></div>`;
  },
  // ----- config helpers -----
  _pCfg(id) { const r = this._rooms && this._rooms.find((x) => x.id === id); return r && r.panel ? r : null; },
  _pEnts(room) {
    const p = room.panel, s = new Set(), add = (e) => e && s.add(e);
    (p.lights || []).forEach((l) => { add(l.entity); add(l.warning); add(l.presets); add(l.speed); });
    (p.scenes || []).forEach((x) => add(x.entity));
    const a = this._pAir(room); Object.values(a._l).flat().forEach((x) => add(x.entity));
    const c = this._pClim(p); add(c.entity);
    const f = this._pObj(p.fan); ["entity", "speed", "mode", "night", "swing_h", "swing_v", "timer"].forEach((k) => add(f[k]));
    this._pBlinds(p).forEach((b) => add(b.entity));
    (p.safety || []).forEach((d) => { add(d.alarm); add(d.battery); add(d.mute); add(d.fault); });
    const bo = this._pClim(p).boost; if (bo) add(bo.timer);
    this._pMedia(p).forEach((m) => { add(m.entity); add(m.sleep_timer); });
    (p.openings || []).forEach((o) => add(o.entity || o));
    this._pAutoSecs(p, room).forEach((sec) => sec.items.forEach((x) => { add(x.entity); add(x.time); }));
    return [...s];
  },
  // automations_auto (v1.1.2): match: ["bedroom_*", ...] against automation entity ids (a plain word = prefix), exclude: [...],
  // strip: name prefixes to drop (default the room name), title, open. Pinned `automations:` are never repeated here.
  _pAutoSecs(p, room) {
    const out = [], pinned = p.automations || [];
    if (pinned.length) out.push({ key: "p", title: p.automations_title || "Automations", open: p.automations_open === true, items: pinned });
    const A = p.automations_auto; if (!A || !this._hass) return out;
    const cfg = typeof A === "string" || Array.isArray(A) ? { match: [].concat(A) } : A;
    const rx = (g) => new RegExp("^" + String(g).replace(/^automation\./, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + (String(g).includes("*") ? "$" : ""), "i");
    const inc = [].concat(cfg.match || []).map(rx), exc = [].concat(cfg.exclude || []).map(rx), seen = new Set(pinned.map((x) => x.entity));
    const strip = [].concat(cfg.strip || [room.name || ""]).filter(Boolean).sort((a, b) => b.length - a.length);
    const items = Object.keys(this._hass.states).filter((id) => id.startsWith("automation.") && !seen.has(id)).filter((id) => { const k = id.slice(11); return inc.some((r) => r.test(k)) && !exc.some((r) => r.test(k)); })
      .map((id) => {
        let n = this._hass.states[id].attributes?.friendly_name || id;
        for (const s of strip) { const m = n.match(new RegExp("^" + s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s+", "i")); if (m) { n = n.slice(m[0].length); break; } }
        return { entity: id, name: n.charAt(0).toUpperCase() + n.slice(1) };
      }).sort((a, b) => a.name.localeCompare(b.name));
    if (items.length) out.push({ key: "a", title: cfg.title || (pinned.length ? "More automations" : "Automations"), open: cfg.open === true, items });
    return out;
  },
  _pBlinds(p) { return (Array.isArray(p.blind) ? p.blind : p.blind ? [p.blind] : []).map((b) => this._pObj(b)).filter((b) => b.entity); },
  _pObj(v) { return v == null ? {} : typeof v === "string" ? { entity: v } : v; },
  _pAir(room) {
    const a = room.panel.air === false ? {} : { temperature: room.temperature, humidity: room.humidity, co2: room.co2, ...(typeof room.panel.air === "object" ? room.panel.air : {}) };
    // a reading can be a list (two places on one panel, v1.6.1): a[k] stays the first entity, a._l[k] holds them all with names
    a._l = {};
    for (const k of ["temperature", "humidity", "co2"]) {
      const v = a[k]; if (!v) continue;
      const l = (Array.isArray(v) ? v : [v]).map((x) => typeof x === "string" ? { entity: x } : x).filter((x) => x && x.entity);
      a._l[k] = l; a[k] = l[0]?.entity;
    }
    return a;
  },
  _pName(id, fallback) { const s = this._st(id); return fallback || (s && s.attributes.friendly_name) || id; },
  _pNight() {
    const h = new Date().getHours(), from = this._config.night_from ?? 19, to = this._config.night_to ?? 7;
    return from > to ? h >= from || h < to : h >= from && h < to;
  },
  _pCall(domain, service, data) { return this._hass ? Promise.resolve(this._hass.callService(domain, service, data)) : Promise.reject(new Error("no hass")); },
  // blind buttons (v1.4.2): once HA accepts the command the tapped button lights like an on tile; RTS blinds can't report,
  // so it stays lit 5 s (Stop 1.5 s; a new tap on the same blind replaces the last); Zigbee ones stay lit while HA says they're moving. A refused command flashes red.
  _pCover(b, j, key, service, data) {
    // our own command knows the direction (a preset: target vs where it is now), so the arrows never guess from the ticks
    const t0 = Date.now(), cur = this._st(b.entity)?.attributes?.current_position;
    const dir = key === "open_cover" ? 1 : key === "close_cover" ? -1 : data.position != null && cur != null ? Math.sign(data.position - cur) : 0;
    this._pCall("cover", service, { entity_id: b.entity, ...data }).then(
      () => { const ms = key === "stop_cover" ? 1500 : 5000; this._pCvFb = { b: j, key, until: Date.now() + ms, t0, dir }; this._pCvKick(ms + 100); },
      () => { this._pCvFb = { b: j, key, err: true, until: Date.now() + 1600, t0 }; this._pCvKick(1700); });
  },
  _pCvKick(ms) { clearTimeout(this._pCvT); this._pRender(); this._pCvT = setTimeout(() => { this._pRender(); }, ms); },
  // Zigbee Somfys stay "open" while moving and only tick current_position about once a second, so motion is read from that:
  // position changed in the last 2.5 s = moving, the direction says which arrow lights (also when an automation moved it)
  _pCvMotion(b, j) {
    const so = this._st(b.entity), pos = so?.attributes?.current_position;
    if (so?.attributes?.assumed_state || pos == null) return 0;
    const m = (this._pCvPos = this._pCvPos || {}), r = m[b.entity], now = Date.now();
    if (!r) { m[b.entity] = { pos, t: 0, dir: 0 }; return 0; }
    // the Somfys first report their target (a big jump), then the real position from where they started: a jump sets the
    // direction but not the baseline, or the next real tick would read as going the other way (the arrows flickered)
    if (pos !== (r.seen ?? r.pos)) { r.seen = pos; r.dir = pos > r.pos ? 1 : -1; r.t = now; if (Math.abs(pos - r.pos) <= 8) r.pos = pos; }
    else if (now - r.t > 2500) r.pos = pos;  // settled: whatever it says now is the baseline
    const f = this._pCvFb, mine = f && f.b === j && f.dir && !f.err && now - f.t0 < 120000;
    // Stop means stopped: drop the arrows at once, and swallow the last tick or two while it settles
    if (f && f.b === j && f.key === "stop_cover" && !f.err && now - f.t0 < 3000) { r.t = 0; return 0; }
    const st = so.state, dir = st === "opening" ? 1 : st === "closing" ? -1 : now - r.t < 2500 ? (mine ? f.dir : r.dir) : 0;
    if (dir) { clearTimeout(this._pCvMT); this._pCvMT = setTimeout(() => this._pRender(), 2600); }
    return dir;
  },
  // while a blind is on the move (or our command is still fresh) the "you are here" preset marker is hidden: the Somfys report
  // the target first and then their real position, which made the old preset flash back on (v1.5.0)
  _pCvBusy(b, j) { const f = this._pCvFb, now = Date.now(); return !!this._pCvMotion(b, j) || !!(f && f.b === j && !f.err && f.key !== "stop_cover" && now < f.until); },
  _pCvCls(b, j, key) {
    const f = this._pCvFb, now = Date.now(), dir = this._pCvMotion(b, j);
    if (f && f.b === j && f.key === key && f.err && now < f.until) return " err";
    if ((key === "open_cover" && dir > 0) || (key === "close_cover" && dir < 0)) return " fb";
    if (!f || f.b !== j || f.key !== key || f.err) return "";
    if (now < f.until) return " fb";
    // a preset stays lit while its blind is still on the way
    if (/^p/.test(key) && dir && now - f.t0 < 120000) return " fb";
    return "";
  },
  _pMore(id) { this.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: id }, bubbles: true, composed: true })); },

  // ----- open / close -----
  _pOpen(id) {
    const room = this._pCfg(id); if (!room) return false;
    this._pRoom = id; this._pAutoOpen = null; this._pSheet = null; this._pHist = null; this._pHistAt = 0; this._pCam = null; this._pYoto = null; this._pYLib = null; this._pMC = null;
    this._watch = null; // panel entities join the watch list while it's open
    const el = this._$("pnl");
    el.hidden = false; el.scrollTop = 0;
    // a fresh room starts from empty blocks (kept nodes would hold the previous room's handlers)
    el.querySelector(".pb")?.replaceChildren(); this._pParts = null; this._pLast = null;
    requestAnimationFrame(() => el.classList.add("open"));
    this._pRender(true);
    // graphs: last fetch for this room shows at once; a fresh one (and the camera) waits for the popup to finish opening
    const hrs = room.panel.air?.hours ?? 6, ids = fpAirIds(room), hc = ids.map((id) => FP_HCACHE[`${hrs}:${id}`]);
    if (hc.some(Boolean)) { this._pHist = {}; ids.forEach((id, i) => hc[i] && (this._pHist[id] = hc[i].pts)); this._pRender(); }
    const oldest = hc.every(Boolean) ? Math.min(...hc.map((x) => x.at)) : 0;
    this._pHistAt = oldest;
    this._pOpenedAt = Date.now();
    clearTimeout(this._pHistT);
    if (ids.length && Date.now() - oldest > FP_HFRESH) this._pHistT = setTimeout(() => this._pFetchHist(), 450);
    clearInterval(this._pSec); this._pSec = setInterval(() => {
      if (this.hasAttribute("fp-paused")) return;
      // the hand steps in the same moment as the digits (a twelfth of a turn a second); still when the device asks for less motion
      this.shadowRoot.querySelectorAll(".tmc[data-end]").forEach((s) => {
        const n = Math.max(0, Math.round((+s.dataset.end - Date.now()) / 1000)), t = fpMMSS(n);
        if (s.textContent === t) return;
        s.textContent = t;
        const hd = s.parentElement && s.parentElement.querySelector(".tmh");
        if (hd && !FP_RM.matches) hd.style.transform = `rotate(${((12 - (n % 12)) % 12) * 30}deg)`;
      });
    }, 200);
    clearInterval(this._pTick); this._pTick = setInterval(() => { this._pRender(); if (Date.now() - this._pHistAt > 600000) this._pFetchHist(); }, 30000);
    return true;
  },
  _pClose() {
    const el = this._$("pnl"); if (!el) return;
    el.classList.remove("open"); this._pSheet = null;
    clearInterval(this._pTick); clearInterval(this._pSec);
    setTimeout(() => { if (!el.classList.contains("open")) { el.hidden = true; el.innerHTML = ""; this._pRoom = null; this._pCam = null; this._pYoto = null; this._pYLib = null; this._pMC = null; this._watch = null; } }, 260);
  },

  async _pFetchHist(withClimate) {
    const room = this._pCfg(this._pRoom); if (!room || !this._hass) return;
    const rid = this._pRoom;
    this._pHistAt = Date.now();
    const a = this._pAir(room), hrs = room.panel.air?.hours ?? 6;
    const ids = Object.values(a._l).flat().map((x) => x.entity);
    const out = { ...(this._pHist || {}) };
    try {
      if (ids.length) {
        const r = await this._hass.callWS({ type: "history/history_during_period", start_time: new Date(Date.now() - hrs * 3600e3).toISOString(), entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false });
        const at = Date.now();
        for (const id of ids) { out[id] = (r[id] || []).map((p) => [p.lu * 1000, parseFloat(p.s)]).filter((p) => isFinite(p[1])); FP_HCACHE[`${hrs}:${id}`] = { at, pts: out[id] }; }
      }
      // the 24h heating history is big (full attributes) and only the heating sheet uses it: fetched when that opens
      const c = this._pClim(room.panel).entity;
      if (c && withClimate) {
        const r = await this._hass.callWS({ type: "history/history_during_period", start_time: new Date(Date.now() - 24 * 3600e3).toISOString(), entity_ids: [c], minimal_response: false, no_attributes: false, significant_changes_only: false });
        out[c] = (r[c] || []).map((p) => ({ t: (p.lu || p.lc) * 1000, cur: parseFloat(p.a?.current_temperature), tgt: parseFloat(p.a?.temperature), heat: p.a?.hvac_action ? p.a.hvac_action === "heating" : null, mode: p.s }));
      }
    } catch (e) { console.warn("floorplan-card: history unavailable", e); }
    if (this._pRoom !== rid) return;
    this._pHist = out; this._pRender(); // new history only changes the graphs: patch them, no rebuild
    if (withClimate) this._pSheetRender(room);
  },

  // ----- drawing -----
  _pRender(force) {
    const el = this._$("pnl"); if (!el || el.hidden || !this._pRoom) return;
    if (this._pBusy && !force) { this._pDirty = true; return; }
    const room = this._pCfg(this._pRoom); if (!room) return;
    const h = this._pHTML(room);
    if (!force && h === this._pLast) return;
    this._pLast = h;
    let body = el.querySelector(".pb");
    if (!body) { el.innerHTML = `<button class="px pxf" aria-label="Back to the floorplan">${FP_IC.x}</button><div class="pb"></div><div class="sheet" id="psheet"></div><div class="pconf" id="pconf" hidden></div>`; body = el.querySelector(".pb"); el.querySelector(".pxf").addEventListener("click", (e) => { e.stopPropagation(); this._pClose(); }); }
    // patch only the blocks that changed (header + each section). Replacing the whole scroller on every
    // state change made mobile WebKit flash, drop icons and leave blank areas mid-scroll.
    const parts = h.split(/(?=<section>)/), old = this._pParts || [];
    let kids = [...body.children];
    // a section that comes or goes (media starts playing...) only adds or drops a block; the rest are morphed in place
    if (kids.length !== parts.length || old.length !== kids.length) {
      if (!this._pParts || old.length !== kids.length) this._pParts = [];
      while (body.children.length < parts.length) { const d = document.createElement("div"); d.className = "pk"; body.appendChild(d); }
      while (body.children.length > parts.length) body.lastElementChild.remove();
      kids = [...body.children]; this._pParts.length = parts.length;
    }
    parts.forEach((html, i) => {
      if (this._pParts[i] === html) return;
      fpMorph(kids[i], html); this._pParts[i] = html;
      // keep loop animations (avatar, fan) on the page clock so a redraw doesn't restart them
      try { for (const an of kids[i].getAnimations({ subtree: true })) if (an.effect && an.effect.getTiming().iterations === Infinity) an.startTime = 0; } catch (e) {}
      this._pBind(room, kids[i]);
      if (kids[i].querySelector("#pcam")) { const w = 500 - (Date.now() - (this._pOpenedAt || 0)); w > 0 ? setTimeout(() => this._pRoom && this._pCamera(this._pCfg(this._pRoom)), w) : this._pCamera(room); }
      kids[i].querySelectorAll(".mprog i").forEach((b) => this._pProg(b));
      this._pYotoAttach(room, kids[i]); this._pCardAttach(room, kids[i]);
      if (kids[i].querySelector(".mqw")) requestAnimationFrame(() => kids[i].querySelectorAll(".mqw").forEach((el) => this._pMq(el)));
    });
    this._pSheetRender(room);
  },

  _pHTML(room) {
    const p = room.panel, gs = 1;
    let h = `<div class="ph">${this._pAvatar(p)}<div class="pht"><div class="pname">${fpEsc(p.name || room.name || room.id)}</div><div class="psum">${this._pSummary(room)}</div></div>
      <span class="pxs"></span></div>`;
    // scenes (`scenes_first: true` tucks them under the Lights heading, above the lamps, v1.2.4)
    let sh = "", inl = "";
    if ((p.scenes || []).length) {
      sh += `<section><div class="sh"><span>${fpEsc(p.scenes_title || "Scenes")}</span></div><div class="chips2">`;
      const act = this._pActiveScene(p);
      p.scenes.forEach((s, i) => { const st = this._st(s.entity), on = (st && s.entity.startsWith("script.") && st.state === "on") || i === act; sh += `<button class="chip2${on ? " on" : ""}" data-a="scene" data-i="${i}">${on ? '<i class="dot"></i>' : ""}${fpEsc(s.name || this._pName(s.entity))}</button>`; });
      sh += `</div></section>`;
      if (p.scenes_first && (p.lights || []).length) { inl = `<div class="lsh">${fpEsc(p.scenes_title || "Scenes")}</div>` + sh.slice(sh.indexOf('<div class="chips2">'), -"</section>".length).replace('class="chips2"', 'class="chips2 lsc"'); sh = ""; }
    }
    // lights
    if ((p.lights || []).length) {
      // more than 5 tiles in a group: even rows (6 = 3+3, 7 = 4+3) in the same number of rows as 5 across, never a lone tile (v1.6.1)
      const grp = [[]]; p.lights.forEach((l) => l.heading ? grp.push([]) : grp[grp.length - 1].push(l));
      let gi = 0; const lt = () => { const n = grp[gi++].length; return n > 5 ? `<div class="lt" style="grid-template-columns:repeat(${Math.ceil(n / Math.ceil(n / 5))},minmax(0,1fr))">` : `<div class="lt">`; };
      h += `<section><div class="sh"><span>${fpEsc(p.lights_title || "Lights")}</span>${p.all_off === false ? "" : `<button class="alloff" data-a="alloff">All off</button>`}</div>${inl}${lt()}`;
      // each `heading:` closes the grid and opens a new one, so a short group (4 plugs) spans the width like the others (v1.2.6)
      p.lights.forEach((l, i) => { h += l.heading ? `</div><div class="lsh">${fpEsc(l.heading)}</div>${lt()}` : this._pTile(l, i); });
      h += `</div></section>`;
    }
    h += sh;
    // air + climate + fan
    const a = this._pAir(room), c = this._pClim(p), f = this._pObj(p.fan);
    const tiles = [["temperature", "Temperature", "var(--fp-hot)"], ["humidity", "Humidity", "var(--fp-cold)"], ["co2", "CO₂", null]].flatMap(([k, label, col]) => (a._l[k] || []).map((x) => [k, x.name ? `${label} · ${x.name}` : label, col, x.entity, x.name]));
    if (tiles.length || c.entity || c.card || f.entity) {
      h += `<section><div class="sh"><span>${tiles.length ? `Air · last ${p.air?.hours ?? 6} hours` : "Climate"}</span></div>`;
      if (tiles.length) {
        const cols = tiles.length;
        h += `<div class="air${cols > 2 ? " n3" : ""}" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">`;
        for (const [k, label, col, id, nm] of tiles) {
          const v = this._num(id), u = this._st(id)?.attributes?.unit_of_measurement || "";
          const band = k === "co2" && v != null ? this._co2Band(v) : null, c2 = band ? `var(--fp-co2-${band})` : col;
          const txt = v == null ? "–" : k === "temperature" ? `${v.toFixed(1)} ${u || "°C"}` : k === "humidity" ? `${Math.round(v)}%` : `${Math.round(v)}`;
          // styled after mini-graph-card (v1.1.7): big light value + small unit, icon top right, filled graph edge to edge
          const num = v == null ? "–" : k === "temperature" ? v.toFixed(1) : Math.round(v).toLocaleString(), unit = v == null ? "" : k === "temperature" ? (u || "°C") : k === "humidity" ? "%" : "ppm";
          const ic = { temperature: "therm2", humidity: "drop", co2: "air" }[k];
          h += `<div class="stat mg" data-a="more" data-e="${fpEsc(id)}" aria-label="${fpEsc(label)}"><div class="mgt"><span class="mgv">${num}<small>${unit}</small></span><i style="color:${c2}">${FP_IC[ic]}</i></div>${nm ? `<small class="mgs">${fpEsc(nm)}</small>` : ""}${k === "co2" && band && band !== "good" ? `<small class="mgs" style="color:${c2}">${band === "poor" ? "Very stuffy" : "Stuffy"}</small>` : ""}${this._pSpark(id, c2, true, k === "co2")}</div>`;
        }
        h += `</div>`;
      }
      if (c.card) h += `<div class="mchost" data-i="climate" data-keep></div>`;
      else if (c.entity) h += this._pClimateRow(c);
      if (f.entity) h += this._pFanRow(f);
      h += `</section>`;
    }
    // room: blind + media
    const bl = this._pBlinds(p), ms = this._pMedia(p);
    if (bl.length || ms.length) {
      h += `<section><div class="sh"><span>Room</span></div>`;
      bl.forEach((b, j) => {
        const pos = this._st(b.entity)?.attributes?.current_position, hasP = (b.positions || []).length;
        const row = `<div class="row${hasP ? " bin" : ""}"><div class="n" role="button" data-a="more" data-e="${fpEsc(b.entity)}"><b>${fpEsc(b.name || (bl.length > 1 ? this._pName(b.entity) : "Blind"))}</b>${pos != null ? `<small>${pos}% open</small>` : ""}</div><button class="ib${this._pCvCls(b, j, "open_cover")}" data-a="cover" data-b="${j}" data-s="open_cover" aria-label="Up">${FP_IC.up}</button><button class="ib${this._pCvCls(b, j, "stop_cover")}" data-a="cover" data-b="${j}" data-s="stop_cover" aria-label="Stop">${FP_IC.stop}</button><button class="ib${this._pCvCls(b, j, "close_cover")}" data-a="cover" data-b="${j}" data-s="close_cover" aria-label="Down">${FP_IC.dn}</button>${b.my ? `<button class="ib txt${this._pCvCls(b, j, "my")}" data-a="my" data-b="${j}">My</button>` : ""}</div>`;
        if (!hasP) { h += row; return; }
        // fixed stops (Somfy blinds, v1.2.5): icons fill with the share that's shut; the last button opens
        // HA's own cover dialog for fine tuning (low winter sun). Tapping the blind's name does the same.
        h += `<div class="bblk">${row}<div class="bpos">${b.positions.map((x, k) => `<button class="bp${pos != null && !this._pCvBusy(b, j) && Math.abs(pos - x.position) <= 2 ? " on" : ""}${this._pCvCls(b, j, `p${k}`)}" data-a="cpos" data-b="${j}" data-k="${k}" aria-label="${fpEsc(x.name ?? `${x.position}% open`)}">${fpShutter(x.position)}</button>`).join("")}<button class="bp" data-a="more" data-e="${fpEsc(b.entity)}" aria-label="Fine tune">${FP_IC.tune}</button></div></div>`;
      });
      ms.forEach((m, i) => { h += this._pMediaRow(m, i); });
      h += `</section>`;
    }
    // safety (v1.2.0): smoke / CO detectors — status, battery, a guarded test and a mute
    if ((p.safety || []).length) {
      h += `<section><div class="sh"><span>Safety</span></div>`;
      p.safety.forEach((d, j) => {
        const al = this._st(d.alarm)?.state === "on", na = !this._st(d.alarm), bat = d.battery ? this._num(d.battery) : null;
        const flt = d.fault && !/^(normal|ok|off|none|unknown)$/i.test(this._st(d.fault)?.state || "normal"), muted = d.mute && this._st(d.mute)?.state === "on";
        const sub = na ? "Unavailable" : al ? (d.alarm_text || "Alarm!") : [flt ? "Fault" : "All clear", bat != null ? `battery ${Math.round(bat)}%` : null, muted ? "muted" : null].filter(Boolean).join(" · ");
        h += `<div class="row sfr${al ? " al" : flt || (bat != null && bat < 20) ? " wn" : ""}"><span class="fi" role="button" data-a="more" data-e="${fpEsc(d.alarm)}">${FP_IC[al ? "alarm" : "shield"]}</span><div class="n" data-a="more" data-e="${fpEsc(d.alarm)}"><b>${fpEsc(d.name || this._pName(d.alarm))}</b><small>${sub}</small></div>${d.test ? `<button class="ib txt" data-a="stest" data-i="${j}">Test</button>` : ""}${d.mute ? `<button class="ib txt${muted ? " on" : ""}" data-a="smute" data-i="${j}">${muted ? "Unmute" : "Silence"}</button>` : ""}</div>`;
      });
      h += `</section>`;
    }
    // security
    const cam = this._pObj(p.camera), ops = p.openings || [];
    if (cam.entity || cam.card || ops.length) {
      h += `<section><div class="sh"><span>Security</span></div>`;
      if (cam.entity || cam.card) h += `<div class="cam2" id="pcam" data-keep></div>`;
      if (ops.length) h += `<div class="opg">${ops.map((o) => {
        o = this._pObj(o); const open = this._isOpen(o.entity), na = !this._st(o.entity);
        const id = o.entity || "", kind = o.kind || (/motion|occupancy|presence/.test(id) ? "motion" : /window|velux/.test(id) ? "window" : /hatch/.test(id) ? "hatch" : "door");
        const st = na ? "Unavailable" : kind === "motion" ? (open ? "Detected" : "Clear") : open ? "Open" : "Closed";
        const cls = open ? (kind === "motion" ? " mot" : " open") : "";
        return `<div class="opt${cls}" role="button" tabindex="0" data-a="more" data-e="${fpEsc(id)}"><span class="fi">${FP_IC[open ? kind + "_o" : kind] || FP_IC.door}</span><div><b>${fpEsc(o.name || this._pName(id))}</b><small>${st}</small></div></div>`;
      }).join("")}</div>`;
      h += `</section>`;
    }
    // automations: the pinned list (`automations:`) and/or the room's own, found by entity id (`automations_auto:`)
    for (const sec of this._pAutoSecs(p, room)) {
      // hidden behind a header unless that section is set open; the header says how many are on
      const open = (this._pAutoOpen || {})[sec.key] ?? sec.open, nOn = sec.items.filter((x) => this._st(x.entity)?.state === "on").length;
      h += `<section><button class="sh shx${open ? " open" : ""}" data-a="autos" data-k="${sec.key}" aria-expanded="${open}"><span>${fpEsc(sec.title)}</span><small>${nOn} of ${sec.items.length} on</small><i>${FP_IC.chev}</i></button>`;
      if (open) sec.items.forEach((x) => {
        const on = this._st(x.entity)?.state === "on", t = x.time ? this._st(x.time)?.state : null;
        const tt = t && /^\d\d:\d\d/.test(t) ? t.slice(0, 5) : t;
        h += `<div class="row aur${on ? "" : " off"}"><div class="n"><b>${fpEsc(x.name || this._pName(x.entity))}</b>${x.subtitle ? `<small>${fpEsc(x.subtitle)}</small>` : ""}</div>${tt ? `<button class="aut" data-a="more" data-e="${fpEsc(x.time)}" aria-label="Change time">${fpEsc(tt)}</button>` : ""}<button class="sw${on ? " on" : ""}" data-a="auto" data-e="${fpEsc(x.entity)}" aria-label="On/off"></button></div>`;
      });
      h += `</section>`;
    }
    return h + `<div style="height:10px"></div>`;
  },

  _pSummary(room) {
    if (room.panel?.header_readings === false) return "";
    const a = this._pAir(room), parts = [];
    const t = this._num(a.temperature); if (t != null) parts.push(`${t.toFixed(1)} ${this._st(a.temperature)?.attributes?.unit_of_measurement || "°C"}`);
    const hu = this._num(a.humidity); if (hu != null) parts.push(`${Math.round(hu)}%`);
    const co = this._num(a.co2); if (co != null) parts.push(`<span style="color:var(--fp-co2-${this._co2Band(co)})">CO₂ ${Math.round(co)}</span>`);
    return parts.join(" · ");
  },

  // the scene in effect (v1.1.1): HA doesn't say, so it's the last one activated (scene state = its time, script last_triggered),
  // as long as a room light is still on and none of them has changed more than 20 s after it ran
  _pActiveScene(p) {
    let best = -1, bt = 0;
    (p.scenes || []).forEach((s, i) => {
      const st = s.entity && this._st(s.entity); if (!st) return;
      const t = Date.parse(s.entity.startsWith("scene.") ? st.state : st.attributes?.last_triggered);
      if (isFinite(t) && t > bt) { bt = t; best = i; }
    });
    if (best < 0) return -1;
    const ls = (p.lights || []).filter((l) => !l.heading).map((l) => this._st(this._pObj(l).entity)).filter(Boolean);
    if (!ls.some((s) => s.state === "on")) return -1;
    return ls.every((s) => Date.parse(s.last_updated) <= bt + 20000) ? best : -1;
  },
  _pSpark(id, col, fill, bands) {
    let d = this._pHist && this._pHist[id];
    // a reading that hasn't changed in the window comes back as a single point: carry it on to now (flat line)
    if (d && d.length) { const last = d[d.length - 1]; if (last[0] < Date.now() - 60000) d = d.concat([[Date.now(), last[1]]]); }
    if (!d || d.length < 2) return `<svg class="spk" viewBox="0 0 100 28"></svg>`;
    const t1 = Date.now(), t0 = Math.min(d[0][0], t1 - 6 * 3600e3), r0 = fill ? fpResample(d, t0, t1, 72, 1) : fpResample(d, t0, t1, 30, 2);
    if (r0.length < 2) return `<svg class="spk" viewBox="0 0 100 28"></svg>`;
    const vs = r0.map((p) => p[1]), r = Math.max(Math.max(...vs) - Math.min(...vs), 0.5), mn = (Math.max(...vs) + Math.min(...vs)) / 2 - r / 2;
    const P = r0.map(([t, v]) => [((t - t0) / (t1 - t0)) * 100, 24 - ((v - mn) / r) * 19]);
    P[0][0] = 0; P[P.length - 1][0] = 100;
    if (fill) {
      const gid = `${this._uid}-sg${(this._sgN = (this._sgN || 0) + 1) % 1000}`, line = fpCurve(P);
      // CO₂ (v1.1.8): the line and its fill take the band colour of each stretch — green, amber, red — via hard stops at the thresholds
      let stroke = col || "var(--fp-text)", defs = `<linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:${col};stop-opacity:.35"/><stop offset="1" style="stop-color:${col};stop-opacity:.04"/></linearGradient>`;
      if (bands) {
        // vertical blocks: each stretch of time takes the colour of its band, fill and line alike
        const bd = (v) => v >= (this._config.co2_alert ?? 2000) ? "poor" : v >= (this._config.co2_warn ?? 1000) ? "fair" : "good";
        const seq = r0.map(([, v], i) => [P[i][0], bd(v)]); let segs = [], cur = seq[0][1], x0 = 0;
        for (let i = 1; i < seq.length; i++) if (seq[i][1] !== cur) { const xm = (seq[i - 1][0] + seq[i][0]) / 2; segs.push([x0, xm, cur]); x0 = xm; cur = seq[i][1]; }
        segs.push([x0, 100, cur]);
        const st = (op) => segs.map(([s, e, k]) => `<stop offset="${(s / 100).toFixed(4)}" style="stop-color:var(--fp-co2-${k});stop-opacity:${op}"/><stop offset="${(e / 100).toFixed(4)}" style="stop-color:var(--fp-co2-${k});stop-opacity:${op}"/>`).join("");
        defs = `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" x2="100" y1="0" y2="0">${st(".25")}</linearGradient><linearGradient id="${gid}l" gradientUnits="userSpaceOnUse" x1="0" x2="100" y1="0" y2="0">${st("1")}</linearGradient>`;
        stroke = `url(#${gid}l)`;
      }
      return `<svg class="spk mgg" viewBox="0 0 100 28" preserveAspectRatio="none"><defs>${defs}</defs><path d="${line} L100,28 L0,28 Z" fill="url(#${gid})"/><path d="${line}" fill="none" stroke="${stroke}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    }
    return `<svg class="spk" viewBox="0 0 100 28" preserveAspectRatio="none"><path d="${fpCurve(P)}" fill="none" stroke="${col || "var(--fp-text)"}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  },

  // a light's colour for its tile: the bulb's own colour when it has one, the theme's primary for plain dimmers
  _pLColor(st) {
    if (!st || st.state !== "on") return null;
    const a = st.attributes || {}, m = a.color_mode;
    if (Array.isArray(a.hs_color) && m !== "color_temp" && m !== "brightness" && m !== "onoff") return `hsl(${Math.round(a.hs_color[0])},${Math.min(100, Math.round(a.hs_color[1]))}%,60%)`;
    if (Array.isArray(a.rgb_color) && m && m !== "brightness" && m !== "onoff") return fpRgb(a.rgb_color);
    return "var(--primary-color)";
  },
  _pGlyphKind(l) {
    if (l.icon) return l.icon;
    const f = (this._config.fixtures || []).find((x) => x.entity === l.entity || (x.channels || []).some((c) => c.entity === l.entity));
    return !f ? "lamp" : f.type === "zone" ? "spots" : f.type === "strip" ? "strip" : "lamp";
  },
  _pGlyph(kind, col, b, on, rb, cols) {
    const M = "var(--fp-muted)";
    if (FP_IC[kind] && !["fan", "spots", "strip", "lamp"].includes(kind)) return `<span class="tic" style="color:${on ? col : M}">${FP_IC[kind]}</span>`;
    if (kind === "fan") return `<span class="tfan${on ? " on" : ""}" style="color:${on ? col : M}">${FP_IC.fan}</span>`;
    if (kind === "spots") return `<svg viewBox="0 0 30 30">${[[9, 10], [21, 10], [9, 20], [21, 20]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3" fill="none" stroke="${on ? col : M}" stroke-opacity="${on ? 1 : 0.55}" stroke-width="1.4"/>`).join("")}</svg>`;
    // WLED running a rainbow-type effect: the strip icon shows the rainbow too (still, like the plan)
    if (kind === "strip" && rb) return `<svg viewBox="0 0 30 30"><defs><linearGradient id="${rb}" x1="0" x2="1" y1="0" y2="0">${cols ? cols.map((c, j) => `<stop offset="${cols.length > 1 ? (j / (cols.length - 1)).toFixed(3) : 0}" stop-color="${c}"/>`).join("") : fpRainbowStops()}</linearGradient></defs><rect x="3" y="15" width="24" height="10" rx="3" fill="url(#${rb})" opacity=".3"/><line x1="4" y1="15" x2="26" y2="15" stroke="url(#${rb})" stroke-width="2" stroke-linecap="round"/></svg>`;
    if (kind === "strip") return `<svg viewBox="0 0 30 30">${on ? `<rect x="3" y="15" width="24" height="10" rx="3" fill="${col}" opacity=".25"/>` : ""}<line x1="4" y1="15" x2="26" y2="15" stroke="${on ? col : M}" stroke-opacity="${on ? 1 : 0.55}" stroke-width="2" stroke-linecap="round"/></svg>`;
    const R = 10, a0 = -Math.PI / 2, p = (a) => `${(15 + R * Math.cos(a)).toFixed(2)},${(15 + R * Math.sin(a)).toFixed(2)}`;
    if (!on) return `<svg viewBox="0 0 30 30"><circle cx="15" cy="15" r="${R}" fill="none" stroke="${M}" stroke-opacity=".55" stroke-width="1.3"/></svg>`;
    const arc = b >= 0.995 ? `M${p(a0)} A${R},${R} 0 1 1 ${p(a0 + Math.PI)} A${R},${R} 0 1 1 ${p(a0)}` : `M${p(a0)} A${R},${R} 0 ${b > 0.5 ? 1 : 0} 1 ${p(a0 + 2 * Math.PI * b)}`;
    // lamp: glows like it does on the plan, but here the glow follows brightness (1-100%)
    const gl = 0.25 + 0.75 * b;
    return `<svg viewBox="0 0 30 30" style="overflow:visible;filter:drop-shadow(0 0 ${(2 + 7 * b).toFixed(1)}px color-mix(in srgb,${col} ${Math.round(gl * 100)}%,transparent))"><circle cx="15" cy="15" r="${R}" fill="${col}" fill-opacity="${(0.15 + 0.25 * b).toFixed(2)}" stroke="${M}" stroke-opacity=".35"/><path d="${arc}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linecap="round"/></svg>`;
  },
  _pTile(l, i) {
    const st = this._st(l.entity), on = st?.state === "on", na = !st || st.state === "unavailable";
    // a WLED on one of its presets: the tile icon wears that preset's colours, like its swatch in the sheet
    const pst = l.presets && this._st(l.presets), pcur = pst && (pst.attributes?.options || []).includes(pst.state) ? pst.state : null;
    const pc = pcur ? this._pPresetCols(pcur, l) : null, pimg = on && pcur ? this._pPresetImg(pcur, l) : null;
    const a = st?.attributes || {}, b = a.brightness != null ? a.brightness / 255 : 1, col = this._pGlyphKind(l) === "fan" ? "var(--fp-fan)" : (on && l.color) || this._pLColor(st) || "var(--primary-color)";   // `color:` pins a channel colour (TV notification strip)
    const fx = a.effect && !/^(none|off)$/i.test(a.effect) ? a.effect : null;
    const txt = na ? "Unavailable" : on ? (a.brightness != null ? `${Math.max(1, Math.round(b * 100))}%` : "On") + (fx && l.show_effect !== false ? ` · ${fpEsc(fx)}` : "") : "Off";
    // a dimmer reporting a fault: amber chevron on the tile, the message itself lives in its sheet
    const warn = !!(l.warning && this._st(l.warning)?.state === "on"), modes = a.supported_color_modes || [];
    const more = warn || l.presets || l.speed || (!na && modes.some((m) => m !== "onoff"));
    const style = `--tc:${col};` + (on ? `background:color-mix(in srgb,${col} ${Math.round(8 + 16 * b)}%,transparent);border-color:color-mix(in srgb,${col} ${Math.round(30 + 30 * b)}%,transparent);` : "");
    return `<div class="tl${na ? " na" : ""}" role="button" tabindex="0" data-a="light" data-i="${i}" style="${style}">${pimg && this._pGlyphKind(l) === "strip" ? `<span class="tpi" data-bg="${this._pPresetGrad(pcur, l)}"><img src="${fpEsc(pimg)}" alt=""></span>` : this._pGlyph(this._pGlyphKind(l), col, b, on, on && (pc || fpEffect(a.effect)) ? `${this._uid}-trb${i}` : null, pc)}<b>${fpEsc(l.name || this._pName(l.entity))}</b><small>${txt}</small>${more ? `<button class="cvt${warn ? " wn" : ""}" data-a="sheet" data-k="light" data-i="${i}" aria-label="More controls">${FP_IC.chev}</button>` : ""}<span class="df"></span></div>`;
  },
  // air conditioner (v1.6.1): a climate entity that can cool, dry or just blow gets its own row and sheet. Told apart by
  // its hvac_modes, so no option is needed. Labels for HA's mode names, and for the fan and swing names some units use.
  _pAC(st) { return (st?.attributes?.hvac_modes || []).some((m) => /^(cool|dry|fan_only)$/.test(m)); },
  _pACMode(m) { return { heat_cool: "Auto", auto: "Auto", cool: "Cool", heat: "Heat", dry: "Dry", fan_only: "Fan", off: "Off" }[m] || (m ? m[0].toUpperCase() + m.slice(1) : ""); },
  _pACFan(m, all) {
    const lad = ["low", "lowMedium", "medium", "mediumHigh", "high"].filter((x) => all.includes(x));
    if (lad.length > 3 && lad.includes(m)) return String(lad.indexOf(m) + 1);
    return { auto: "Auto", night: "Quiet", quiet: "Quiet", silence: "Quiet" }[m] || m.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (x) => x.toUpperCase());
  },
  _pACSwing(m) { return { off: "Off", H: "Side to side", V: "Up and down", "H+V": "Both", C: "Comfort", "H+C": "Comfort + side", "V+C": "Comfort + up and down", both: "Both", vertical: "Up and down", horizontal: "Side to side", on: "On" }[m] || m; },
  _pACIcon(mode) { return mode === "cool" ? ["snow", " cool"] : mode === "fan_only" ? ["fan", " fano"] : mode === "dry" ? ["drop", " cool"] : mode === "off" || !mode ? ["therm", ""] : ["therm", " heat"]; },
  _pEnergy(c) { const e = c.energy && this._st(c.energy); if (!e || !isFinite(parseFloat(e.state))) return null; const v = parseFloat(e.state); return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${e.attributes.unit_of_measurement || "kWh"}`; },
  _pClimateRow(c) {
    const st = this._st(c.entity), a = st?.attributes || {}, act = a.hvac_action || st?.state;
    if (this._pAC(st)) {
      const off = st.state === "off", [ic, cl] = this._pACIcon(st.state), en = this._pEnergy(c);
      const sub = [off ? "Off" : `${this._pACMode(st.state)} ${a.temperature != null ? Number(a.temperature).toFixed(1) + "°" : ""}`.trim(), a.current_temperature != null ? `reads ${Number(a.current_temperature).toFixed(1)}°` : null, en ? `${en} today` : null].filter(Boolean).join(" · ");
      return `<div class="row tap" data-a="sheet" data-k="climate"><span class="fi${cl}">${FP_IC[ic]}</span><div class="n"><b>${fpEsc(c.name || "Air conditioning")}</b><small>${sub}</small></div>${off ? `<button class="ib" data-a="hvac" aria-label="Turn on">${FP_IC.power}</button>` : `<button class="ib" data-a="tgt" data-d="-1" aria-label="Lower">−</button><button class="ib" data-a="tgt" data-d="1" aria-label="Raise">+</button>`}</div>`;
    }
    const sub = st ? `${st.state === "off" ? "Off" : `Target ${a.temperature != null ? Number(a.temperature).toFixed(1) + "°" : "–"}`} · ${fpEsc(act)}${a.current_temperature != null ? ` · reads ${Number(a.current_temperature).toFixed(1)}°` : ""}` : "Unavailable";
    return `<div class="row tap" data-a="sheet" data-k="climate"><span class="fi${act === "heating" ? " heat" : ""}">${FP_IC.therm}</span><div class="n"><b>${fpEsc(c.name || "Heating")}</b><small>${sub}</small></div><button class="ib" data-a="tgt" data-d="-1" aria-label="Lower">−</button><button class="ib" data-a="tgt" data-d="1" aria-label="Raise">+</button></div>`;
  },
  _pFan(f) {
    const st = this._st(f.entity), on = st?.state === "on", sp = this._num(f.speed), max = f.speed_max ?? (+(this._st(f.speed)?.attributes?.max) || 100);
    return { st, on, sp: sp ?? 0, max };
  },
  _pFanRow(f) {
    const { on, sp, max } = this._pFan(f), mode = f.mode ? this._st(f.mode)?.state : null;
    const swing = [f.swing_h, f.swing_v].some((e) => e && this._pSwingOn(e));
    const dur = sp <= max * 0.25 ? 1.5 : sp <= max * 0.62 ? 1 : 0.5;
    const sub = on ? [f.night && this._st(f.night)?.state === "on" ? "Night" : mode && !/unknown|unavailable/.test(mode) ? fpEsc(mode) : null, `speed ${Math.round(sp)} of ${max}`, swing ? "swinging" : null].filter(Boolean).join(" · ") : "Off";
    // the whole row opens the fan sheet, as the heating row does (v1.5.1); the power button still just toggles
    let h = `<div class="row tap fan${on ? " on" : ""}" data-a="sheet" data-k="fan"><span class="fi spin"${on ? ` style="--spin:${dur}s"` : ""}>${FP_IC.fan}</span><div class="n"><b>${fpEsc(f.name || "Fan")}</b><small>${sub}</small></div><button class="ib${on ? " on" : ""}" data-a="fan" aria-label="Fan on/off">${FP_IC.power}</button>`;
    if (on) {
      h += `<div class="fx">${f.speed ? `<button class="ib" data-a="fspd" data-d="-1" aria-label="Slower">−</button><div class="spd"><i style="width:${Math.min(100, (sp / max) * 100)}%"></i></div><button class="ib" data-a="fspd" data-d="1" aria-label="Faster">+</button>` : ""}</div>`;
      const modes = f.mode ? this._st(f.mode)?.attributes?.options || [] : [], nightOn = f.night && this._st(f.night)?.state === "on";
      if (modes.length || f.night || f.swing_h || f.swing_v) {
        h += `<div class="fx fx2">${modes.length || f.night ? `<div class="seg">${modes.map((o) => `<button class="${o === mode && !nightOn ? "on" : ""}" data-a="fmode" data-o="${fpEsc(o)}">${fpEsc(o)}</button>`).join("")}${f.night ? `<button class="${nightOn ? "on" : ""}" data-a="fnight">Night</button>` : ""}</div>` : ""}<span class="gap"></span>`;
        if (f.swing_h) h += `<button class="ib${this._pSwingOn(f.swing_h) ? " on" : ""}" data-a="swing" data-e="${fpEsc(f.swing_h)}" aria-label="Side to side">↔</button>`;
        if (f.swing_v) h += `<button class="ib${this._pSwingOn(f.swing_v) ? " on" : ""}" data-a="swing" data-e="${fpEsc(f.swing_v)}" aria-label="Up and down">↕</button>`;
        h += `</div>`;
      }
    }
    return h + `</div>`;
  },
  _pSwingOn(id) { const s = this._st(id)?.state; return !!s && !/^(off|0|none|unknown|unavailable|false|disabled|close)$/i.test(s); },
  // a now-playing line that doesn't fit drifts to its end, pauses and drifts back (as on the media stage card)
  _pMq(el) {
    const s = el.firstElementChild; if (!s) return;
    const d = s.scrollWidth - el.clientWidth, on = d > 2;
    el.classList.toggle("scroll", on);
    if (on) { el.style.setProperty("--mq-dist", `-${d + 8}px`); el.style.setProperty("--mq-time", `${Math.max(8, 6 + d / 18)}s`); }
  },
  _pProg(b) {
    const dur = +b.dataset.dur, pos = +b.dataset.pos, upd = Date.parse(b.dataset.upd), play = b.dataset.play === "1";
    const now = play && isFinite(upd) ? Math.min(dur, pos + (Date.now() - upd) / 1000) : pos;
    b.getAnimations().forEach((x) => x.cancel());
    b.style.width = `${(now / dur) * 100}%`;
    if (play && now < dur) b.animate([{ width: `${(now / dur) * 100}%` }, { width: "100%" }], { duration: (dur - now) * 1000, easing: "linear", fill: "forwards" });
  },
  // `climate: {card: {...}}` (v1.7.0) shows that card in place of the row; its entity still counts for the plan and summary
  _pClim(p) { const c = this._pObj(p.climate); return c.card && !c.entity ? { ...c, entity: c.card.entity } : c; },
  _pMedia(p) { return (Array.isArray(p.media) ? p.media : p.media ? [p.media] : []).map((m) => this._pObj(m)).filter((m) => m.entity || m.card); },
  // Yotos use the Yoto player card when it's loaded (v1.4.0); without it they fall back to the row below
  _pYotoHass(h) { if (this._pYoto) for (const k in this._pYoto) this._pYoto[k].hass = h; if (this._pYLib) this._pYLib.hass = h; if (this._pMC) for (const k in this._pMC) this._pMC[k].hass = h; },
  // a media entry or climate with `card:` (v1.6.6, v1.7.0) shows that Lovelace card in place of the row (a media card for a TV, say): built once
  // per popup, kept across redraws and given hass on every update, like the camera
  async _pCardAttach(room, root) {
    const boxes = root.querySelectorAll(".mchost"); if (!boxes.length) return;
    let helpers; try { helpers = await window.loadCardHelpers(); } catch (e) { return; }
    boxes.forEach((box) => {
      const i = box.dataset.i, m = i === "climate" ? this._pClim(room.panel) : this._pMedia(room.panel)[+i]; if (!m || !m.card) return;
      this._pMC = this._pMC || {};
      const key = JSON.stringify(m.card);
      let el = this._pMC[i];
      if (!el || el._fpKey !== key) { el = helpers.createCardElement(Object.assign({}, m.card)); el._fpKey = key; this._pMC[i] = el; }
      el.hass = this._hass;
      if (el.parentNode !== box) box.replaceChildren(el);
    });
  },
  _pYotoOk(m) { return /yoto/i.test(m.entity) && m.yoto_card !== false && !!customElements.get("yoto-player-card"); },
  _pYotoAttach(room, root) {
    root.querySelectorAll(".yhost").forEach((box) => {
      const i = +box.dataset.i, m = this._pMedia(room.panel)[i]; if (!m) return;
      this._pYoto = this._pYoto || {};
      let pl = this._pYoto[i];
      if (!pl || pl._fpEnt !== m.entity) {
        pl = document.createElement("yoto-player-card"); pl.setAttribute("embedded", ""); pl._fpEnt = m.entity;
        pl.setConfig({ type: "custom:yoto-player-card", entity: m.entity, name: m.name || "Yoto", ...(m.sleep_timer !== undefined ? { sleep_timer: m.sleep_timer } : {}), ...(m.sleep_minutes ? { sleep_minutes: m.sleep_minutes } : {}) });
        pl.addEventListener("yoto-library-open", (e) => { e.preventDefault(); this._pSheet = { k: "yoto", i }; this._pSheetRender(this._pCfg(this._pRoom), true); });
        pl.addEventListener("yoto-history-open", (e) => { e.preventDefault(); this._pSheet = { k: "media", i }; this._pSheetRender(this._pCfg(this._pRoom), true); });
        this._pYoto[i] = pl;
      }
      pl.hass = this._hass;
      if (pl.parentNode !== box) box.replaceChildren(pl);
    });
  },
  _pMediaRow(m, i = 0) {
    if (m.card) return `<div class="mchost" data-i="${i}" data-keep></div>`;
    if (this._pYotoOk(m)) return `<div class="yhost" data-i="${i}" data-keep></div>`;
    // resources load in any order: if the Yoto card arrives after us, redraw with it
    if (/yoto/i.test(m.entity) && m.yoto_card !== false && !this._pYWait) { this._pYWait = 1; customElements.whenDefined("yoto-player-card").then(() => { if (this._pRoom) { this._pLast = null; this._pParts = []; this._pRender(); } }); }
    const st = this._st(m.entity), a = st?.attributes || {}, playing = st?.state === "playing";
    const tm = m.sleep_timer ? this._st(m.sleep_timer) : null, active = tm && tm.state === "active";
    let left = null;
    // running sleep timer: amber button, ticking hand and an mm:ss countdown (a 1 s ticker updates only that text)
    let end = null, secs = null;
    if (active && tm.attributes.finishes_at) { end = new Date(tm.attributes.finishes_at).getTime(); secs = Math.max(0, Math.round((end - Date.now()) / 1000)); }
    else if (tm && tm.state === "paused" && tm.attributes.remaining) { const [H, M, S] = tm.attributes.remaining.split(":").map(Number); secs = H * 3600 + M * 60 + (S || 0); }
    // TV: "Series · S2E3 · Title"; music: "Artist – Title" (`show: album` gives "Album – Title": Yotos put the author in artist); otherwise the title (Kodi, Sonos, Yoto all fill these in)
    // Roon (and some others) keep the last track's details after the queue is cleared: only trust them while something is loaded
    const live = st && /^(playing|paused|buffering|on)$/.test(st.state);
    const ep = a.media_season != null && a.media_episode != null ? `S${a.media_season}E${a.media_episode}` : null;
    // Yotos default to the album (the card's name; their artist is the author), anything else to the artist
    const by = (m.show || (/yoto/i.test(m.entity) ? "album" : "artist")) === "album" ? a.media_album_name || a.media_artist : a.media_artist;
    const ttl = a.media_series_title ? [a.media_series_title, ep, a.media_title].filter(Boolean).join(" · ") : by && a.media_title ? `${by} – ${a.media_title}` : a.media_title;
    // a player that's gone (v1.6.5): no play or stop to press. Plex clients only exist while the Plex app is open, so "Off"
    const gone = !st || /^(unavailable|unknown)$/.test(st.state), plexOff = gone && /^media_player\.plex_/.test(m.entity);
    const what = ttl && live ? fpEsc(ttl) : plexOff ? "Off" : st ? fpEsc(st.state[0].toUpperCase() + st.state.slice(1)) : "Unavailable";
    const sub = what;
    const pic = m.artwork !== false && a.entity_picture && live ? a.entity_picture : null;
    const dur = +a.media_duration, pos = +a.media_position, upd = a.media_position_updated_at;
    const bar = dur > 0 && isFinite(pos) && live ? `<div class="mprog"><i data-pos="${pos}" data-dur="${dur}" data-upd="${fpEsc(upd || "")}" data-play="${playing ? 1 : 0}"></i></div>` : "";
    const ctl = `<button class="ib${playing ? " on" : ""}" data-a="pp" data-i="${i}" aria-label="Play or pause">${playing ? FP_IC.pause : FP_IC.play}</button>${tm ? `<button class="tm${secs != null ? " run" : ""}" data-a="sleep" data-i="${i}" aria-label="Sleep timer">${secs != null ? FP_IC.timerRun : FP_IC.timer}<span class="tmc"${end ? ` data-end="${end}"` : ""}>${secs != null ? fpMMSS(secs) : "Timer"}</span></button>` : `<button class="ib" data-a="mstop" data-i="${i}" aria-label="Stop">${FP_IC.stop}</button>`}`;
    const sc = (m.shortcuts || []).length ? `<div class="msc">${m.shortcuts.map((s, k) => `<button class="mscb" data-a="mplay" data-i="${i}" data-k="${k}" aria-label="${fpEsc(s.name || "Play")}">${s.image ? `<img src="${fpEsc(s.image)}" alt="">` : fpEsc(s.name || "▶")}</button>`).join("")}</div>` : "";
    const vol = a.volume_level != null && m.volume !== false ? Math.round(a.volume_level * 100) : null;
    const vs = vol != null ? `<div class="mvol"><button class="mvi${a.is_volume_muted ? " muted" : ""}" data-a="mute" data-i="${i}" aria-label="Mute">${a.is_volume_muted ? FP_IC.volx : FP_IC.vol}</button><input type="range" min="0" max="100" step="1" value="${vol}" data-mv="${i}" aria-label="Volume" style="--v:${vol}%"><span class="mvn">${vol}</span></div>` : "";
    return `<div class="row media">${pic ? `<img class="mart" src="${fpEsc(pic)}" alt="">` : ""}<div class="n"><b>${fpEsc(m.name || this._pName(m.entity))}</b><small class="mqw"><span class="mq">${sub}</span></small>${bar}</div>${m.history !== false ? `<button class="ib mh" data-a="sheet" data-k="media" data-i="${i}" aria-label="Today">${FP_IC.hist}</button>` : ""}${gone ? "" : ctl}${vs}${sc}</div>`;
  },

  async _pCamera(room) {
    const cam = this._pObj(room.panel.camera), box = this.shadowRoot.getElementById("pcam"); if (!(cam.entity || cam.card) || !box) return;
    if (!this._pCam) {
      try {
        const helpers = await window.loadCardHelpers();
        // default: Advanced Camera Card (v1.0.9: far lighter than picture-entity); `card:` hands it any card config,
        // `camera_card: picture-entity` falls back to HA's own card
        const pe = cam.camera_card === "picture-entity";
        const cc = cam.card ? Object.assign({}, cam.card)
          : pe ? { type: "picture-entity", entity: cam.entity, camera_view: cam.camera_view || "auto", show_name: false, show_state: false, tap_action: { action: "more-info" } }
          : (({ entity, card, camera_card, camera_view, ...acc }) => ({ type: "custom:advanced-camera-card", cameras: [{ camera_entity: entity }], ...acc }))(cam); // any other key (menu, live, profiles...) goes straight to the camera card
        // menu on the right unless the config says otherwise 
        if (cc.type === "custom:advanced-camera-card" && !cc.menu) cc.menu = { alignment: "right" };
        this._pCam = helpers.createCardElement(cc);
      } catch (e) { box.textContent = "Camera"; return; }
    }
    this._pCam.hass = this._hass;
    const b2 = this.shadowRoot.getElementById("pcam"); if (b2 && this._pCam.parentNode !== b2) b2.replaceChildren(this._pCam);
  },

  // ----- interaction -----
  // a preview file that isn't there (or a preset renamed in WLED): drop the image, show the colour swatch instead
  _pImgFallback() {
    if (this._pImgFb) return; this._pImgFb = true;
    this.shadowRoot.addEventListener("error", (e) => { const im = e.target, h = im && im.parentNode; if (im.tagName === "IMG" && h && h.dataset.bg) { h.style.background = h.dataset.bg; im.remove(); } }, true);
  },
  _pBind(room, root) {
    const R = root || this._$("pnl").querySelector(".pb");
    this._pImgFallback();
    // volume: live number while dragging, one volume_set on release (no re-render mid-drag)
    R.querySelectorAll("input[data-mv]").forEach((r) => {
      if (r._fpB) return; r._fpB = 1; fpGuard(r);
      const m = this._pMedia(room.panel)[+r.dataset.mv], lab = r.parentNode.querySelector(".mvn");
      const done = () => { this._pBusy = false; if (this._pDirty) { this._pDirty = false; this._pRender(); } };
      r.addEventListener("pointerdown", (e) => { e.stopPropagation(); this._pBusy = true; });
      r.addEventListener("input", () => { lab.textContent = r.value; r.style.setProperty("--v", `${r.value}%`); });
      r.addEventListener("change", () => { this._pCall("media_player", "volume_set", { entity_id: m.entity, volume_level: +r.value / 100 }); done(); });
      r.addEventListener("pointerup", done); r.addEventListener("pointercancel", done);
    });
    // a station logo that fails to load falls back to its name
    R.querySelectorAll(".mscb img").forEach((im) => !im._fpB && (im._fpB = 1) && im.addEventListener("error", () => { const b = im.parentNode; b.textContent = b.getAttribute("aria-label") || "Play"; b.classList.add("txt"); }));
    R.querySelectorAll("[data-a]").forEach((n) => {
      if (n._fpB) return; n._fpB = 1;
      const a = n.dataset.a;
      if (a === "light") return this._pGesture(n, room);
      n.addEventListener("click", (e) => { e.stopPropagation(); this._pAct(a, n, room); });
    });
  },
  _pAct(a, n, room) {
    const p = room.panel, i = +n.dataset.i;
    const f = this._pObj(p.fan), c = this._pClim(p), m = this._pMedia(p)[+n.dataset.i || 0] || {}, b = this._pBlinds(p)[+n.dataset.b || 0] || {};
    switch (a) {
      case "close": return this._pClose();
      case "alloff": return this._pConfirm(p.all_off_confirm ? "Turn off every light?" : null, () => this._pCall("light", "turn_off", { entity_id: typeof p.all_off === "string" ? p.all_off : p.lights.map((l) => l.entity || "").filter((e) => e.startsWith("light.")) }));
      case "scene": {
        const s = p.scenes[i], go = () => {
          if (s.action) { const [d, sv] = s.action.split("."); this._pCall(d, sv, { ...(s.data || {}), ...(s.target ? { entity_id: s.target } : {}) }); }
          else if (s.entity.startsWith("script.")) this._pCall("script", "toggle", { entity_id: s.entity });
          else this._pCall(s.entity.split(".")[0], "turn_on", { entity_id: s.entity });
        };
        return this._pConfirm(this._pNeedConfirm(s.confirm) ? `${s.name || "Run this"}?` : null, go);
      }
      case "more": return this._pMore(n.dataset.e);
      case "sheet": this._pSheet = { k: n.dataset.k, i }; return this._pSheetRender(room, true);
      case "tgt": {
        const st = this._st(c.entity); if (!st) return;
        const step = c.step ?? st.attributes.target_temp_step ?? 0.5;
        this._pTgt = (this._pTgt ?? +st.attributes.temperature) + step * +n.dataset.d;
        clearTimeout(this._pTgtT);
        const rs = n.closest(".row")?.querySelector("small"); if (rs) rs.textContent = `Target ${this._pTgt.toFixed(1)}° · sending…`;
        const sh = this.shadowRoot.querySelector(".tgt b"); if (sh) sh.textContent = `${this._pTgt.toFixed(1)}°`;
        if (this._pSheet?.k === "climate") this._pSheetRender(room);
        this._pTgtT = setTimeout(() => { this._pCall("climate", "set_temperature", { entity_id: c.entity, temperature: this._pTgt }); this._pTgt = null; }, 900);
        return;
      }
      case "hvac": { const st = this._st(c.entity);
        // an aircon goes back to the mode it was last in, where it can (turn_on, feature 256)
        if (this._pAC(st) && !c.on_mode && (st.attributes.supported_features & 384) === 384) return this._pCall("climate", st.state === "off" ? "turn_on" : "turn_off", { entity_id: c.entity });
        return this._pCall("climate", "set_hvac_mode", { entity_id: c.entity, hvac_mode: st?.state === "off" ? (c.on_mode || "heat") : "off" }); }
      case "acm": return this._pCall("climate", "set_hvac_mode", { entity_id: c.entity, hvac_mode: n.dataset.o });
      case "acf": return this._pCall("climate", "set_fan_mode", { entity_id: c.entity, fan_mode: n.dataset.o });
      case "acs": return this._pCall("climate", "set_swing_mode", { entity_id: c.entity, swing_mode: n.dataset.o });
      case "acp": { const st = this._st(c.entity), ps = st?.attributes?.preset_modes || [], none = ps.find((x) => /^none$/i.test(x));
        return this._pCall("climate", "set_preset_mode", { entity_id: c.entity, preset_mode: st?.attributes?.preset_mode === n.dataset.o && none ? none : n.dataset.o }); }
      case "boost": { const bo = (Array.isArray(c.boost) ? c.boost : [c.boost])[+n.dataset.k || 0];
        if (bo.script) return this._pCall("script", "turn_on", { entity_id: bo.script });
        return this._pCall(...(bo.action || "tado.set_climate_timer").split("."), { entity_id: c.entity, ...(bo.data || { time_period: `00:${String(bo.minutes ?? 30).padStart(2, "0")}:00`, temperature: bo.temperature ?? 21 }) }); }
      case "bcancel": { const bo = Array.isArray(c.boost) ? c.boost[0] : c.boost; return this._pCall("script", "turn_on", { entity_id: bo.cancel }); }
      case "fan": return this._pCall("fan", "toggle", { entity_id: f.entity });
      case "fspd": {
        const { sp, max } = this._pFan(f), v = Math.max(1, Math.min(max, (this._pFsp ?? sp) + +n.dataset.d));
        this._pFsp = v; clearTimeout(this._pFspT);
        const bar = n.parentNode.querySelector(".spd i"); if (bar) bar.style.width = (v / max) * 100 + "%";
        n.closest(".row").querySelector("small").textContent = `speed ${v} of ${max}`;
        this._pFspT = setTimeout(() => { this._pCall("number", "set_value", { entity_id: f.speed, value: v }); this._pFsp = null; }, 600);
        return;
      }
      case "fmode": if (f.night && this._st(f.night)?.state === "on") this._pCall("switch", "turn_off", { entity_id: f.night }); return this._pCall("select", "select_option", { entity_id: f.mode, option: n.dataset.o });
      case "fnight": return this._pCall(f.night.split(".")[0], "toggle", { entity_id: f.night });
      case "swing": {
        const id = n.dataset.e, d = id.split(".")[0];
        if (d === "switch") return this._pCall("switch", "toggle", { entity_id: id });
        const opts = this._st(id)?.attributes?.options || [], off = opts.find((o) => /^(off|0|none|close|disabled)$/i.test(o)), first = opts.find((o) => o !== off);
        return this._pCall("select", "select_option", { entity_id: id, option: this._pSwingOn(id) ? off : first });
      }
      case "ftimer": return this._pCall("number", "set_value", { entity_id: f.timer, value: +n.dataset.v });
      case "cover": return this._pCover(b, +n.dataset.b || 0, n.dataset.s, n.dataset.s, {});
      case "cpos": return this._pCover(b, +n.dataset.b || 0, `p${n.dataset.k}`, "set_cover_position", { position: b.positions[+n.dataset.k].position });
      case "stest": { const d = p.safety[i]; return this._pConfirm(`Sound a test alarm on ${d.name || "the detector"}?`, () => this._pCall(d.test.split(".")[0] === "script" ? "script" : "button", d.test.split(".")[0] === "script" ? "turn_on" : "press", { entity_id: d.test }), true); }
      case "smute": { const d = p.safety[i]; return this._pCall(d.mute.split(".")[0], "toggle", { entity_id: d.mute }); }
      case "my": {
        const j = +n.dataset.b || 0, sc = b.my.split(".")[0] === "script", t0 = Date.now();
        return this._pCall(sc ? "script" : "button", sc ? "turn_on" : "press", { entity_id: b.my }).then(
          () => { this._pCvFb = { b: j, key: "my", until: Date.now() + 5000, t0 }; this._pCvKick(5100); },
          () => { this._pCvFb = { b: j, key: "my", err: true, until: Date.now() + 1600, t0 }; this._pCvKick(1700); });
      }
      case "pp": return this._pCall("media_player", "media_play_pause", { entity_id: m.entity });
      case "mplay": { const s = (m.shortcuts || [])[+n.dataset.k]; if (!s) return;
        if (s.script) return this._pCall("script", "turn_on", { entity_id: s.script });
        return this._pCall("media_player", "play_media", { entity_id: m.entity, media_content_id: s.content_id, media_content_type: s.content_type || "music" }); }
      case "autos": { const k = n.dataset.k, sec = this._pAutoSecs(p, room).find((x) => x.key === k); this._pAutoOpen = { ...(this._pAutoOpen || {}), [k]: !((this._pAutoOpen || {})[k] ?? sec?.open) }; return this._pRender(); }
      case "mute": return this._pCall("media_player", "volume_mute", { entity_id: m.entity, is_volume_muted: !this._st(m.entity)?.attributes?.is_volume_muted });
      case "mstop": return this._pCall("media_player", "media_stop", { entity_id: m.entity });
      case "sleep": {
        // cycle the sleep timer: off -> first option -> next ... -> off. The timer lives in HA, so it keeps running with the dashboard closed.
        const opts = m.sleep_minutes || [10, 20, 30], tm = this._st(m.sleep_timer);
        const cur = tm && tm.state !== "idle" ? +(tm.attributes.duration || "0:0:0").split(":").reduce((x, y) => x * 60 + +y, 0) / 60 : 0;
        const k = opts.indexOf(Math.round(cur)), next = tm && tm.state !== "idle" ? opts[k + 1] : opts[0];
        if (next) this._pCall("timer", "start", { entity_id: m.sleep_timer, duration: `00:${String(next).padStart(2, "0")}:00` });
        else this._pCall("timer", "cancel", { entity_id: m.sleep_timer });
        return;
      }
      case "auto": { const e = n.dataset.e, x = (p.automations || []).find((y) => y.entity === e) || { entity: e }, on = this._st(x.entity)?.state === "on"; return this._pConfirm(this._pNeedConfirm(x.confirm) ? `Turn ${on ? "off" : "on"} ${x.name || "this"}?` : null, () => this._pCall(x.entity.split(".")[0], on ? "turn_off" : "turn_on", { entity_id: x.entity })); }
      case "back": this._pSheet = null; return this._pSheetRender(room);
      case "pw": { const l = this._pSheetLight(room); return l && this._pToggle(l); }
      case "preset": { const l = this._pSheetLight(room); return this._pCall("select", "select_option", { entity_id: l.presets, option: n.dataset.o }); }
      case "swatch": { const l = this._pSheetLight(room); return this._pCall("light", "turn_on", { entity_id: l.entity, rgb_color: n.dataset.c.split(",").map(Number) }); }
    }
  },
  _pNeedConfirm(c) { return c === true || (c === "night" && this._pNight()); },
  _pConfirm(msg, go, danger) {
    if (!msg) return go();
    const box = this.shadowRoot.getElementById("pconf"); if (!box) return go();
    box.classList.toggle("dng", !!danger);   // error colour for things with consequences: alarm tests, power plugs (v1.2.6)
    box.innerHTML = `<span>${fpEsc(msg)}</span><button data-c="0">Cancel</button><button class="yes" data-c="1">Yes</button>`;
    box.hidden = false;
    box.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { box.hidden = true; if (b.dataset.c === "1") go(); }));
    clearTimeout(this._pConfT); this._pConfT = setTimeout(() => (box.hidden = true), 6000);
  },
  _pToggle(l) {
    const st = this._st(l.entity), on = st?.state === "on";
    const dom = l.entity.split(".")[0], svc = ["light", "switch", "fan", "input_boolean"].includes(dom) ? dom : "homeassistant";
    // `confirm: always` asks both ways (plugs for computers: switching one off by accident hurts, v1.2.5)
    const ask = l.confirm === "always" || (!on && this._pNeedConfirm(l.confirm));
    this._pConfirm(ask ? `Turn ${on ? "off" : "on"} ${l.name || "this light"}?` : null, () => this._pCall(svc, on ? "turn_off" : "turn_on", { entity_id: l.entity }), l.confirm === "always");
  },
  // tap = toggle (only a clean tap: scrolling never toggles), hold = details, drag sideways = dim
  _pGesture(n, room) {
    const l = room.panel.lights[+n.dataset.i]; let sx, sy, b0, mode, held, to, bri;
    const end = () => { clearTimeout(to); sx = null; this._pBusy = false; n.classList.remove("dimming"); if (this._pDirty) { this._pDirty = false; this._pRender(); } };
    n.querySelector(".cvt")?.addEventListener("pointerdown", (e) => e.stopPropagation());
    n.querySelector(".cvt")?.addEventListener("click", (e) => { e.stopPropagation(); this._pSheet = { k: "light", i: +n.dataset.i }; this._pSheetRender(room, true); });
    n.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      sx = e.clientX; sy = e.clientY; mode = null; held = false; bri = null; this._pBusy = true;
      try { n.setPointerCapture(e.pointerId); } catch (_) {}
      const a = this._st(l.entity)?.attributes || {}; b0 = this._st(l.entity)?.state === "on" && a.brightness != null ? a.brightness / 255 : 0;
      if (!l.entity.startsWith("light.")) return; // switches: tap only
      to = setTimeout(() => { held = true; if (navigator.vibrate) navigator.vibrate(10); this._pSheet = { k: "light", i: +n.dataset.i }; this._pSheetRender(room, true); }, 500);
    });
    n.addEventListener("pointermove", (e) => {
      if (sx == null) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!mode && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) && !held && l.entity.startsWith("light.")) { mode = "dim"; clearTimeout(to); try { n.setPointerCapture(e.pointerId); } catch (_) {} n.classList.add("dimming"); }
      else if (!mode && Math.abs(dy) > 10) { mode = "scroll"; clearTimeout(to); }
      if (mode === "dim") {
        bri = Math.max(0.01, Math.min(1, b0 + dx / (n.offsetWidth * 1.6)));
        n.querySelector("small").textContent = `${Math.round(bri * 100)}%`;
        n.querySelector(".df").style.width = `${bri * 100}%`;
      }
    });
    n.addEventListener("pointerup", () => {
      if (sx == null) return;
      if (mode === "dim" && bri != null) this._pCall("light", "turn_on", { entity_id: l.entity, brightness_pct: Math.round(bri * 100) });
      else if (!mode && !held) this._pToggle(l);
      end();
    });
    n.addEventListener("pointercancel", end);
    n.addEventListener("contextmenu", (e) => e.preventDefault());
    n.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this._pToggle(l); } });
  },

  // ----- detail sheets -----
  _pSheetLight(room) { const s = this._pSheet; return s && s.k === "light" ? room.panel.lights[s.i] : null; },
  _pSheetRender(room, opening) {
    const el = this.shadowRoot.getElementById("psheet"); if (!el) return;
    const s = this._pSheet, pn = this._$("pnl");
    // in a popup the sheet takes the panel's place (the popup scrolls, so an overlay could open off-screen)
    if (pn && pn.classList.contains("popup")) {
      const was = pn.classList.contains("sheeted"), h0 = !!s !== was ? pn.offsetHeight : 0; pn.classList.toggle("sheeted", !!s);
      if (!!s !== was) {
        // the popup glides to its new height (design standard: 0.2 s, never a jump)
        if (!FP_RM.matches && pn.animate) requestAnimationFrame(() => { const h1 = pn.offsetHeight; if (Math.abs(h1 - h0) > 2) pn.animate([{ height: h0 + "px", overflow: "hidden" }, { height: h1 + "px", overflow: "hidden" }], FP_GLIDE); });
        pn.scrollIntoView({ block: "start" });
        // Android back: a sheet is a level of the popup in HA's dialog history (like more-info's sub-pages),
        // so back closes the sheet first, then the popup
        if (s) this._pLevelPush();
        else { const d = history.state && history.state.dialogData; if (d && d.dialogId === this._hid && d.depth === 2) history.back(); }
      }
    }
    if (!s) { el.classList.remove("open"); return; }
    if (s.k === "yoto") {
      // the Yoto card's own library panel, kept as one node (never morphed); its header has the back button
      const m = this._pMedia(room.panel)[s.i];
      if (opening || !this._pYLib || this._pYLib.parentNode !== el) {
        const lib = document.createElement("yoto-library-panel"); lib.entity = m.entity; lib.hass = this._hass;
        lib.addEventListener("yoto-library-close", (e) => { e.stopPropagation(); this._pSheet = null; this._pSheetRender(this._pCfg(this._pRoom)); });
        this._pYLib = lib; this._pSheetLast = null; el.replaceChildren(lib);
      } else this._pYLib.hass = this._hass;
      if (opening) requestAnimationFrame(() => el.classList.add("open"));
      return;
    }
    if (this._pYLib) this._pYLib = null;
    if (this._pBusy && !opening) return;
    if (s.k === "climate" && opening) { const ce = this._pClim(room.panel).entity; if (ce && !(this._pHist && this._pHist[ce])) this._pFetchHist(true); }
    if (s.k === "media" && opening) this._pFetchMediaHist(this._pMedia(room.panel)[s.i]);
    const h = s.k === "media" ? this._pMediaSheet(this._pMedia(room.panel)[s.i]) : s.k === "light" ? this._pLightSheet(room.panel.lights[s.i]) : s.k === "fan" ? this._pFanSheet(this._pObj(room.panel.fan)) : this._pClimateSheet(this._pClim(room.panel), room);
    if (h !== this._pSheetLast || opening) {
      this._pSheetLast = h;
      if (opening) el.innerHTML = h; else fpMorph(el, h);
      el.querySelectorAll("[data-a]").forEach((n) => !n._fpB && (n._fpB = 1) && n.addEventListener("click", (e) => { e.stopPropagation(); this._pAct(n.dataset.a, n, room); }));
      el.querySelectorAll("input[type=range]").forEach((r) => {
        if (r._fpB) return; r._fpB = 1; fpGuard(r);
        const lab = el.querySelector(`[data-for="${r.dataset.k}"]`);
        r.addEventListener("pointerdown", () => (this._pBusy = true));
        r.addEventListener("pointerup", () => setTimeout(() => { if (this._pBusy) { this._pBusy = false; if (this._pDirty) { this._pDirty = false; this._pRender(); } } }, 50));
        r.addEventListener("input", () => { this._pBusy = true; if (lab) lab.textContent = r.dataset.k === "ct" ? `${r.value} K` : r.dataset.k === "fspd" ? r.value : `${r.value}%`; });
        r.addEventListener("change", () => { this._pBusy = false; this._pSlider(r, room); if (this._pDirty) { this._pDirty = false; this._pRender(); } });
      });
    }
    if (opening) requestAnimationFrame(() => el.classList.add("open"));
  },
  _pSlider(r, room) {
    const v = +r.value, k = r.dataset.k, l = this._pSheetLight(room), f = this._pObj(room.panel.fan);
    if (k === "bri") this._pCall("light", "turn_on", { entity_id: l.entity, brightness_pct: v });
    if (k === "ct") this._pCall("light", "turn_on", { entity_id: l.entity, color_temp_kelvin: v });
    if (k === "lspd") this._pCall("number", "set_value", { entity_id: l.speed, value: v });
    if (k === "fspd") this._pCall("number", "set_value", { entity_id: f.speed, value: v });
  },
  _pSheetHead(title, sub, pwOn, pwAct) {
    return `<div class="shd"><button class="bk" data-a="back" aria-label="Back">${FP_IC.back}</button><div class="sht"><b>${fpEsc(title)}</b><small>${sub}</small></div>${pwAct ? `<button class="sw${pwOn ? " on" : ""}" data-a="${pwAct}" aria-label="On/off"></button>` : ""}</div>`;
  },
  _pLightSheet(l) {
    const st = this._st(l.entity), a = st?.attributes || {}, on = st?.state === "on", modes = a.supported_color_modes || [];
    const b = on && a.brightness != null ? Math.round((a.brightness / 255) * 100) : 0, col = this._pLColor(st) || "var(--primary-color)";
    let h = this._pSheetHead(l.name || this._pName(l.entity), on ? `${a.brightness != null ? b + "%" : "On"}${a.effect && !/^(none|off)$/i.test(a.effect) ? " · " + fpEsc(a.effect) : ""}` : "Off", on, "pw") + `<div class="sb">`;
    if (l.warning && this._st(l.warning)?.state === "on") h += `<p class="warn">${fpEsc(l.warning_text || "The dimmer is reporting a load error.")}</p>`;
    if (!modes.length || modes.some((m) => m !== "onoff")) h += `<p>Brightness · <span data-for="bri">${b}%</span></p><input type="range" data-k="bri" min="1" max="100" value="${Math.max(1, b)}" style="--trk:linear-gradient(90deg,color-mix(in srgb,${col} 15%,transparent),${col})" aria-label="Brightness">`;
    if (modes.includes("color_temp")) {
      const lo = a.min_color_temp_kelvin || 2000, hi = a.max_color_temp_kelvin || 6500, k = a.color_temp_kelvin || 2700;
      h += `<p>White · <span data-for="ct">${k} K</span></p><input type="range" data-k="ct" min="${lo}" max="${hi}" step="50" value="${k}" style="--trk:linear-gradient(90deg,#ff9d3c,#ffe3c0,#d9e6ff,#a9c6ff)" aria-label="Colour temperature">`;
    }
    if (modes.some((m) => ["hs", "xy", "rgb", "rgbw", "rgbww"].includes(m))) {
      const sw = l.swatches || ["255,157,60", "255,217,160", "255,77,77", "255,138,0", "255,225,77", "61,220,132", "77,184,255", "163,92,255", "255,79,216", "0,229,192", "106,123,255", "255,255,255", "176,255,77", "255,111,145", "139,92,255", "0,191,255"];
      h += `<p>Colour</p><div class="sw8">${sw.map((c) => `<button style="background:rgb(${c})" data-a="swatch" data-c="${c}" aria-label="Colour"></button>`).join("")}</div>`;
    }
    if (l.presets) {
      const ps = this._st(l.presets), cur = ps?.state;
      h += `<p>Presets</p><div class="pg">${(ps?.attributes?.options || []).map((o) => `<button class="${o === cur ? "on" : ""}" data-a="preset" data-o="${fpEsc(o)}">${this._pPresetImg(o, l) ? `<i class="pim" data-bg="${this._pPresetGrad(o, l)}"><img src="${fpEsc(this._pPresetImg(o, l))}" alt="" loading="lazy"></i>` : `<i style="background:${this._pPresetGrad(o, l)}"></i>`}${fpEsc(this._pPresetName(o, l))}</button>`).join("")}</div>`;
    }
    if (l.speed) { const v = this._num(l.speed) ?? 128, mx = +(this._st(l.speed)?.attributes?.max) || 255; h += `<p>Effect speed</p><input type="range" data-k="lspd" min="0" max="${mx}" value="${v}" aria-label="Effect speed">`; }
    return h + `</div>`;
  },
  _pPresetName(o, l) { return (l.preset_names && l.preset_names[o]) || o.replace(/-c\d+$/i, "").replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()); },
  // animated preview for a preset: preset_images is a folder ("/local/floorplan/wled/bedroom/" + preset + ".webp") or a map
  _pPresetImg(o, l) {
    const pi = l.preset_images; if (!pi || !o) return null;
    if (typeof pi === "string") return `${pi.replace(/\/?$/, "/")}${encodeURIComponent(o)}.webp`;
    return pi[o] || null;
  },
  _pPresetGrad(o, l) { return `linear-gradient(90deg,${this._pPresetCols(o, l).join(",")})`; },
  // colours for a preset: preset_colors from YAML, else guessed from its name (WLED doesn't report a preset's colours)
  _pPresetCols(o, l) {
    if (l.preset_colors && l.preset_colors[o]) return l.preset_colors[o];
    const k = o.toLowerCase(), G = [[/rainbow|prism|pride|disco/, "#f44,#fa3,#ee4,#4e7,#4cf,#66f,#c5f"], [/sleep|night/, "#3a0a55,#d400ff"], [/wake|green|morning/, "#0b3,#7f7"], [/lava|fire|sunset/, "#300,#e30,#fb0"], [/ice|ocean|puddle|water|blue/, "#06f,#0cf,#036"], [/aurora/, "#0a6,#3cf,#a5f"], [/meteor/, "#0cf,#fff,#f40"], [/glitter|twinkle|temperature|warm/, "#ffd9a0,#9cf"], [/shadow|party/, "#f0f,#0ff,#ff0"]];
    const m = G.find(([r]) => r.test(k)); return (m ? m[1] : "#8a97b8,#e6ecff").split(",");
  },
  _pFanSheet(f) {
    const { on, sp, max } = this._pFan(f), modes = f.mode ? this._st(f.mode)?.attributes?.options || [] : [], mode = f.mode ? this._st(f.mode)?.state : null;
    let h = this._pSheetHead(f.name || "Fan", on ? `Speed ${Math.round(sp)} of ${max}` : "Off", on, "fan") + `<div class="sb">`;
    if (f.speed) h += `<p>Speed · <span data-for="fspd">${Math.round(sp)}</span> of ${max}</p><input type="range" data-k="fspd" min="1" max="${max}" step="1" value="${Math.max(1, Math.round(sp))}" style="--trk:linear-gradient(90deg,color-mix(in srgb,var(--success-color,#4caf50) 15%,transparent),var(--success-color,#4caf50))" aria-label="Fan speed">`;
    const nightOn = f.night && this._st(f.night)?.state === "on";
    if (modes.length || f.night) h += `<p>Mode</p><div class="seg">${modes.map((o) => `<button class="${o === mode && !nightOn ? "on" : ""}" data-a="fmode" data-o="${fpEsc(o)}">${fpEsc(o)}</button>`).join("")}${f.night ? `<button class="${nightOn ? "on" : ""}" data-a="fnight">Night</button>` : ""}</div>`;
    if (f.swing_h || f.swing_v) h += `<p>Swing</p><div class="chips2">${f.swing_h ? `<button class="chip2${this._pSwingOn(f.swing_h) ? " on" : ""}" data-a="swing" data-e="${fpEsc(f.swing_h)}">↔ Side to side</button>` : ""}${f.swing_v ? `<button class="chip2${this._pSwingOn(f.swing_v) ? " on" : ""}" data-a="swing" data-e="${fpEsc(f.swing_v)}">↕ Up and down</button>` : ""}</div>`;
    if (f.timer) {
      const cur = this._num(f.timer) ?? 0, opts = f.timer_options || [0, 1, 2, 4, 8], unit = f.timer_unit || "h";
      h += `<p>Off timer</p><div class="chips2">${opts.map((v) => `<button class="chip2${v === cur ? " on" : ""}" data-a="ftimer" data-v="${v}">${v ? `${v} ${unit}` : "None"}</button>`).join("")}</div>`;
    }
    return h + `</div>`;
  },
  // media history (v1.1.1; today from midnight since v1.6.0, as the design standard asks for on/off things): one bar coloured by state, like HA's history panel
  async _pFetchMediaHist(m) {
    if (!m || !this._hass) return;
    this._pMH = this._pMH || {};
    try {
      const r = await this._hass.callWS({ type: "history/history_during_period", start_time: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), entity_ids: [m.entity], minimal_response: true, no_attributes: true, significant_changes_only: false });
      this._pMH[m.entity] = { at: Date.now(), pts: (r[m.entity] || []).map((p) => [(p.lu || p.lc) * 1000, p.s]) };
    } catch (e) { this._pMH[m.entity] = { at: Date.now(), pts: [], err: true }; }
    const room = this._pCfg(this._pRoom); if (room && this._pSheet?.k === "media") this._pSheetRender(room);
  },
  _pMediaSheet(m) {
    if (!m) return "";
    const st = this._st(m.entity), H = this._pMH?.[m.entity];
    const cap = (x) => x ? x[0].toUpperCase() + x.slice(1) : "";
    let h = this._pSheetHead(m.name || this._pName(m.entity), st ? cap(st.state) : "Unavailable") + `<div class="sb"><p>Today</p>`;
    if (!H) return h + `<div class="mhb"></div><p class="mhn">Loading…</p></div>`;
    const t1 = Date.now(), t0 = new Date().setHours(0, 0, 0, 0), pts = H.pts.slice();
    const col = (s) => s === "playing" ? "var(--primary-color)" : s === "paused" ? "color-mix(in srgb,var(--warning-color,#ffa600) 75%,transparent)" : s === "buffering" ? "color-mix(in srgb,var(--primary-color) 45%,transparent)"
      : /^(unavailable|unknown)$/.test(s) ? "transparent" : s === "off" || s === "standby" ? "color-mix(in srgb,var(--fp-text) 8%,transparent)" : "color-mix(in srgb,var(--fp-text) 22%,transparent)";
    const tot = {}; let segs = "";
    pts.forEach(([t, s], k) => {
      const a = Math.max(t, t0), b = k + 1 < pts.length ? pts[k + 1][0] : t1; if (b <= a) return;
      tot[s] = (tot[s] || 0) + (b - a);
      segs += `<i style="left:${(((a - t0) / (t1 - t0)) * 100).toFixed(3)}%;width:${(((b - a) / (t1 - t0)) * 100).toFixed(3)}%;background:${col(s)}" title="${fpEsc(cap(s))}"></i>`;
    });
    // ticks every 6 hours, labelled in local time
    let ticks = "";
    const first = new Date(t0); first.setMinutes(0, 0, 0); first.setHours(Math.ceil((first.getHours() + (t0 > first.getTime() ? 1 : 0)) / 6) * 6);
    for (let t = first.getTime(); t < t1; t += 6 * 3600e3) ticks += `<span style="left:${(((t - t0) / (t1 - t0)) * 100).toFixed(2)}%">${String(new Date(t).getHours()).padStart(2, "0")}:00</span>`;
    const dur = (ms) => { const m2 = Math.round(ms / 60000); return m2 >= 60 ? `${Math.floor(m2 / 60)} h ${m2 % 60} min` : `${m2} min`; };
    const keys = Object.keys(tot).filter((s) => !/^(unavailable|unknown)$/.test(s)).sort((x, y) => tot[y] - tot[x]);
    h += `<div class="mhb">${segs}</div><div class="mht">${ticks}<span style="left:100%">now</span></div>`;
    h += keys.length ? `<div class="mhl">${keys.map((s) => `<span><i style="background:${col(s)}"></i>${fpEsc(cap(s))} <b>${dur(tot[s])}</b></span>`).join("")}</div>` : `<p class="mhn">${H.err ? "History unavailable." : "Nothing yet today."}</p>`;
    return h + `</div>`;
  },
  // heating sheet (mock A): target, the 24 h chart with times, a scale, heating-on periods and "now", then readings as icon tiles
  _pClimateSheet(c, room) {
    const st = this._st(c.entity), a = st?.attributes || {}, off = st?.state === "off", act = a.hvac_action || st?.state || "";
    const tgt = this._pTgt ?? a.temperature, air = this._pAir(room), rt = this._num(air.temperature) ?? (a.current_temperature != null ? +a.current_temperature : null);
    const rh = this._num(air.humidity) ?? (a.current_humidity != null ? +a.current_humidity : null);
    const cap = (x) => x ? x[0].toUpperCase() + x.slice(1) : "";
    const ac = this._pAC(st);
    let h = this._pSheetHead(c.name || (ac ? "Air conditioning" : "Heating"), ac ? (off ? "Off" : this._pACMode(st.state)) : fpEsc(cap(act)), !off, "hvac") + `<div class="sb">`;
    // target (v1.1.3: layout A after trying the dial)
    h += `<div class="tgt"><button class="ib big" data-a="tgt" data-d="-1" aria-label="Lower">−</button><div><b>${off ? "Off" : tgt != null ? Number(tgt).toFixed(1) + "°" : "–"}</b><small>${off ? (ac ? "turned off" : "heating off") : "target"}</small></div><button class="ib big" data-a="tgt" data-d="1" aria-label="Raise">+</button></div>`;
    // readings first (v1.1.5), icons in the same colours as the room's graphs: temperatures orange, humidity blue
    const en = this._pEnergy(c);
    const tiles = [rt != null ? ["therm2", "Room", `${rt.toFixed(1)}°`, "var(--fp-hot)"] : null, a.current_temperature != null && this._num(air.temperature) != null ? ["stat", ac ? "Unit" : "Thermostat", `${Number(a.current_temperature).toFixed(1)}°`, "color-mix(in srgb,var(--fp-hot) 60%,var(--fp-muted))"] : null, rh != null ? ["drop", "Humidity", `${Math.round(rh)}%`, "var(--fp-cold)"] : null, en ? ["bolt", "Today", fpEsc(en).replace(/ (\S+)$/, "<em>$1</em>"), "var(--warning-color,#ffa600)"] : null].filter(Boolean);
    const tgtH = h.slice(h.lastIndexOf('<div class="tgt">')); h = h.slice(0, h.lastIndexOf('<div class="tgt">'));
    if (tiles.length) h += `<div class="hst${tiles.length > 3 ? " n4" : ""}">${tiles.map(([ic, l, v, col]) => `<div><i style="color:${col};background:color-mix(in srgb,${col} 14%,transparent)">${FP_IC[ic]}</i><span><small>${l}</small><b>${v}</b></span></div>`).join("")}</div>`;
    // aircon choices under the target: mode, fan, swing, presets (only the lists the unit reports)
    const acRows = !ac ? "" : (() => {
      const row = (title, act2, list, cur, lab) => list.length > 1 ? `<p>${title}</p><div class="chips2">${list.map((o) => `<button class="chip2${o === cur ? " on" : ""}" data-a="${act2}" data-o="${fpEsc(o)}">${fpEsc(lab(o))}</button>`).join("")}</div>` : "";
      const fm = a.fan_modes || [];
      return row("Mode", "acm", (a.hvac_modes || []).filter((m) => m !== "off"), st.state, (m) => this._pACMode(m))
        + row("Fan", "acf", fm, a.fan_mode, (m) => this._pACFan(m, fm))
        + row("Airflow", "acs", a.swing_modes || [], a.swing_mode, (m) => this._pACSwing(m))
        + row("Presets", "acp", (a.preset_modes || []).filter((m) => !/^none$/i.test(m)), a.preset_mode, (m) => m === "eco" ? "Eco" : m === "boost" ? "Powerful" : m[0].toUpperCase() + m.slice(1));
    })();
    const foot = tgtH + acRows
      + (c.boost ? (() => {
        // boost: one or more chips; with `timer:` running it shows when it ends, and `cancel:` stops it (Nest scripts, v1.2.0)
        const bs = Array.isArray(c.boost) ? c.boost : [c.boost], tm = this._st(bs[0].timer), run = tm && tm.state === "active";
        if (run) { const end = tm.attributes.finishes_at ? new Date(tm.attributes.finishes_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
          return `<div class="chips2"><button class="chip2 on" data-a="${bs[0].cancel ? "bcancel" : "more"}" data-e="${fpEsc(bs[0].timer)}"><i class="cic">${FP_IC.flame}</i>Boosting${end ? ` until ${end}` : ""}${bs[0].cancel ? " · cancel" : ""}</button></div>`; }
        return `<div class="chips2">${bs.map((b, j) => `<button class="chip2" data-a="boost" data-k="${j}"><i class="cic">${FP_IC.flame}</i>${fpEsc(b.name || `Boost ${b.minutes ?? 30} min`)}</button>`).join("")}</div>`;
      })() : "");
    // chart
    const d = this._pHist && this._pHist[c.entity];
    h += `<p>Last 24 hours</p>`;
    if (!(d && d.length > 1)) return h + `<p class="mhn">Loading…</p>${foot}</div>`;
    const t1 = Date.now(), t0 = t1 - 24 * 3600e3, W = 340, H = 130, L = 26, Rr = 8, T = 8, B = 20;
    const X = (t) => L + (W - L - Rr) * ((Math.max(t, t0) - t0) / (t1 - t0));
    const pts = d.filter((p) => isFinite(p.cur)), vals = pts.map((p) => p.cur).concat(pts.map((p) => p.tgt).filter(isFinite));
    if (!vals.length) return h + `<p class="mhn">No history.</p>${foot}</div>`;
    let mn = Math.floor(Math.min(...vals) - 0.5), mx = Math.ceil(Math.max(...vals) + 0.5); if (mx - mn < 3) mx = mn + 3;
    const Y = (v) => T + (H - T - B) * (1 - (v - mn) / (mx - mn));
    const stepv = mx - mn > 8 ? 4 : 2; let grid = "";
    for (let v = Math.ceil(mn / stepv) * stepv; v <= mx; v += stepv) grid += `<line x1="${L}" x2="${W - Rr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="gl"/><text x="${L - 5}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end">${v}°</text>`;
    const f6 = new Date(t0); f6.setMinutes(0, 0, 0); f6.setHours(Math.ceil((f6.getHours() + 1) / 6) * 6);
    for (let t = f6.getTime(); t < t1 - 3600e3; t += 6 * 3600e3) grid += `<line x1="${X(t).toFixed(1)}" x2="${X(t).toFixed(1)}" y1="${T}" y2="${H - B}" class="gl"/><text x="${X(t).toFixed(1)}" y="${H - 5}" text-anchor="middle">${String(new Date(t).getHours()).padStart(2, "0")}:00</text>`;
    grid += `<text x="${W - Rr}" y="${H - 5}" text-anchor="end">now</text>`;
    let shade = "", s0 = null, heatMs = 0;
    // heating shows when it actually heated; an aircon (no hvac_action) shows when it was on, cooling blocks in blue
    const run = (p) => p && (ac && p.heat == null ? p.mode && p.mode !== "off" && p.mode !== "unavailable" : p.heat), shc = (p) => ac && /^(cool|dry)$/.test(p.mode) ? "var(--fp-cold)" : ac && p.mode === "fan_only" ? "var(--fp-fan)" : "var(--fp-hot)";
    let sc = null;
    d.forEach((p, i) => { const e = d[i + 1] ? d[i + 1].t : t1; if (run(p) && s0 == null) { s0 = p.t; sc = shc(p); } if (s0 != null && (!run(d[i + 1]) || shc(d[i + 1]) !== sc)) { const xa = X(s0), xb = X(e); heatMs += e - Math.max(s0, t0); shade += `<rect x="${xa.toFixed(1)}" y="${T}" width="${Math.max(0.8, xb - xa).toFixed(1)}" height="${H - T - B}" fill="${sc}" opacity=".09"/><rect x="${xa.toFixed(1)}" y="${H - B - 4}" width="${Math.max(1.5, xb - xa).toFixed(1)}" height="4" rx="1" fill="${sc}"/>`; s0 = null; } });
    const step = (key) => { let s = ""; pts.forEach((p, i) => { if (!isFinite(p[key])) return; s += `${s ? " L" : "M"}${X(p.t).toFixed(1)},${Y(p[key]).toFixed(1)}`; const nx = pts[i + 1] ? pts[i + 1].t : t1; s += ` L${X(nx).toFixed(1)},${Y(p[key]).toFixed(1)}`; }); return s; };
    const cur = fpResample(pts.map((p) => [p.t, p.cur]), t0, t1, 96).map(([t, v]) => [X(t), Y(v)]), line = fpCurve(cur);
    const last = cur[cur.length - 1], gid = `${this._uid}-hga`;
    const area = last ? `${line} L${last[0].toFixed(1)},${H - B} L${cur[0][0].toFixed(1)},${H - B} Z` : "";
    h += `<svg class="hg2" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--fp-hot)" stop-opacity=".3"/><stop offset="1" stop-color="var(--fp-hot)" stop-opacity="0"/></linearGradient></defs>${grid}${shade}<path d="${area}" fill="url(#${gid})"/><path d="${step("tgt")}" fill="none" stroke="var(--fp-muted)" stroke-width="1.2" stroke-dasharray="3 3"/><path d="${line}" fill="none" stroke="var(--fp-hot)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${last ? `<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5" fill="var(--fp-hot)" stroke="var(--ha-card-background,var(--card-background-color,#111a2e))" stroke-width="2"/>` : ""}</svg>`;
    const hm = Math.round(heatMs / 60000);
    h += `<div class="hlg"><span><i style="background:var(--fp-hot)"></i>Room</span><span><i class="dash"></i>Target</span><span><i style="background:var(--fp-hot);height:4px"></i>${ac ? "On" : "Heating on"} · ${hm >= 60 ? `${Math.floor(hm / 60)} h ${hm % 60} min` : `${hm} min`}</span></div>`;
    return h + foot + `</div>`;
  },
});

// One room's panel on its own: what the plan opens in a browser_mod popup, or place it anywhere by hand
class FloorplanRoomCard extends FloorplanCard {
  setConfig(config) {
    // the popup can hand us the same config again: don't tear down and rebuild for that
    const key = JSON.stringify(config);
    if (key === this._cfgKey && this._built) return;
    this._cfgKey = key;
    const room = config.room || config;
    if (!room.panel) throw new Error("floorplan-room-card: 'room.panel' is required");
    const id = config.room_id || "room";
    this._config = { ...config, rooms: { [id]: room } };
    this._rooms = [{ id, ...room }];
    this._rid = id; this._uid = `fp${++FP_SEQ}`;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this._watch = null; this._built = false;
    if (this._hass) this._build();
  }
  set hass(hass) {
    const old = this._hass; this._hass = hass; this._pYotoHass(hass);
    if (!this._built) { this._build(); return; }
    const ids = this._watch || (this._watch = this._watched());
    if (old && ids.every((id) => old.states[id] === hass.states[id])) return;
    this._schedule();
  }
  get hass() { return this._hass; }
  _build() {
    if (!this._config || !this._hass) return;
    this.shadowRoot.innerHTML = `<style>${this._css()}</style><ha-card class="rc"><div class="pnl popup" id="pnl" hidden></div></ha-card>`;
    this._$ = (id) => this.shadowRoot.getElementById(id);
    this._built = true;
    this._pOpen(this._rid);
  }
  _render() { if (this._hass && this._built && this._pRoom) this._pRender(); }
  _relayout() {}
  connectedCallback() { FP_POP_OPEN.n++; window.dispatchEvent(new Event("fp-popup")); if (this._built && !this._pRoom) this._pOpen(this._rid); }
  disconnectedCallback() {
    FP_POP_OPEN.n = Math.max(0, FP_POP_OPEN.n - 1); window.dispatchEvent(new Event("fp-popup"));
    // closed while on one of our levels: go back past them so the dialog's own entry is what's left
    const d = history.state && history.state.dialogData;
    if (d && d.dialogId === this._hid) history.go(-d.depth);
    clearInterval(this._pTick); clearInterval(this._pSec); this._pRoom = null; this._pCam = null; this._pMC = null; this._pParts = null; const el = this._$ && this._$("pnl"); if (el) el.innerHTML = ""; }
  _popupHost() {
    // the browser_mod popup element HA's dialog manager knows (the one with closeDialog), up through the shadow roots
    let n = this, any = null;
    while ((n = n.parentNode || n.host)) {
      if (typeof n.closeDialog !== "function") continue;
      if (/^browser-mod-popup/.test(n.localName || "")) return n;
      any = any || n;
    }
    return any;
  }
  _pLevelPush() {
    const host = this._popupHost(); if (!host) return;
    this._hid = this._hid || `fp-room-${Math.random().toString(36).slice(2, 8)}`;
    if (host._fpPatched !== this) {
      const orig = host._fpOrigClose || host.closeDialog.bind(host);
      host._fpOrigClose = orig; host._fpPatched = this;
      host.closeDialog = (hs) => {
        const d = hs && hs.dialogData;
        if (d && d.dialogId === this._hid) {
          // in the Yoto library a back first goes from a card's chapters up to the grid
          if (this._pSheet?.k === "yoto" && this._pYLib?.back?.()) { this._pLevelPush(); return false; }
          if (this._pSheet) { this._pSheet = null; this._pSheetRender(this._pCfg(this._pRoom)); } return false;
        }
        return orig(hs);
      };
    }
    const d = history.state && history.state.dialogData, mine = d && d.dialogId === this._hid;
    if (mine && d.depth === 2) return;
    if (!mine) history.pushState({ dialogData: { dialogId: this._hid, depth: 1 } }, "");
    history.pushState({ dialogData: { dialogId: this._hid, depth: 2 } }, "");
  }
  _pClose() {
    // on one of our levels: going back past them lands on the popup's own entry, which HA closes like a back swipe
    const d = history.state && history.state.dialogData;
    if (d && d.dialogId === this._hid) { history.go(-d.depth); return; }
    this.dispatchEvent(new CustomEvent("ll-custom", { bubbles: true, composed: true, detail: { browser_mod: { service: "browser_mod.close_popup", data: { tag: "floorplan-room" } } } }));
  }
  getCardSize() { return 10; }
}
if (!customElements.get("floorplan-room-card")) customElements.define("floorplan-room-card", FloorplanRoomCard);

if (!customElements.get("floorplan-card")) {
  customElements.define("floorplan-card", FloorplanCard);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: "floorplan-card", name: "Floorplan card", description: "Display-only SVG floorplan with lighting" });
  console.info(`%c FLOORPLAN-CARD %c v${FP_VERSION} `, "background:#6aa8ff;color:#fff", "");
}
