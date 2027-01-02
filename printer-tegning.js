// Tegningerne til siden 🖨️ 3D-print: X1C'en med AMS (SVG) og 3D-modellen tegnet lag for lag (canvas).
// Egen tegning, ikke Bambus billeder. Spolernes farve og fylde, lyset og emnet følger printeren.
(() => {
  'use strict';
  const esc = (s) => window.Dash.esc(String(s == null ? '' : s));

  // s = { pct, busy, light, screen, trays: [{ color, type, remain, active, empty }], model: { src, h, box } | cover | mug }
  /* eslint-disable */
  function x1c(s){
 const sh=(c,k)=>{const n=parseInt(c.slice(1),16),f=v=>Math.max(0,Math.min(255,Math.round(k<0?v*(1+k):v+(255-v)*k)));return `rgb(${f(n>>16)},${f(n>>8&255)},${f(n&255)})`};
 const act=s.trays.find(t=>t.active)||{color:'#57d38c'}, H=Math.max(s.model?s.model.h:s.cover?150*s.pct/100:s.mug?130*s.pct/100:0,0), top=(s.model||s.cover?768:742)-H, full=s.trays.filter(t=>!t.empty);
 const spool=(t,i)=>{if(t.empty)return '';const x=82+i*87,w=72,cy=158,R=72,r=34+(R-10-34)*(t.remain==null?60:t.remain)/100,c=t.color;
  let l='';for(let y=cy-r+5;y<cy+r-2;y+=5)l+=`<path d="M${x+9} ${y}h${w-18}" stroke="${sh(c,-.22)}" stroke-width="1" opacity=".55"/>`;
  return `<defs><linearGradient id="prx-f${i}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${sh(c,-.25)}"/><stop offset=".28" stop-color="${sh(c,.38)}"/><stop offset=".55" stop-color="${c}"/><stop offset="1" stop-color="${sh(c,-.5)}"/></linearGradient></defs>
  <rect x="${x+8}" y="${cy-30}" width="${w-16}" height="60" fill="#20232a"/>
  <rect x="${x+8}" y="${cy-r}" width="${w-16}" height="${2*r}" rx="5" fill="url(#prx-f${i})"/>${l}
  <rect x="${x}" y="${cy-R}" width="10" height="${2*R}" rx="5" fill="url(#prx-fl)"/><rect x="${x+w-10}" y="${cy-R}" width="10" height="${2*R}" rx="5" fill="url(#prx-fl)"/>`};
 return `<svg class="pr-x1c" viewBox="${s.vb||'16 44 468 826'}" preserveAspectRatio="xMidYMid ${s.vb?'slice':'meet'}" role="img" aria-label="X1C med AMS">
 <defs>
 <linearGradient id="prx-bd" x1="0" x2="1"><stop offset="0" stop-color="#3a4150"/><stop offset=".035" stop-color="#a9b4c6"/><stop offset=".1" stop-color="#6d7789"/><stop offset=".5" stop-color="#586174"/><stop offset=".9" stop-color="#6d7789"/><stop offset=".965" stop-color="#a3aec0"/><stop offset="1" stop-color="#343a48"/></linearGradient>
 <linearGradient id="prx-hd" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#a7b2c5"/><stop offset=".18" stop-color="#78839a"/><stop offset="1" stop-color="#4d5568"/></linearGradient><linearGradient id="prx-tp" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#4b5364"/><stop offset="1" stop-color="#aab5c7"/></linearGradient>
 <linearGradient id="prx-fl" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#7d828c"/><stop offset=".3" stop-color="#d4d8df"/><stop offset="1" stop-color="#5a5f69"/></linearGradient>
 <linearGradient id="prx-am" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#aab5c7"/><stop offset=".12" stop-color="#59637a"/><stop offset="1" stop-color="#2c3344"/></linearGradient>
 <linearGradient id="prx-ld" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#8e98a8" stop-opacity=".5"/><stop offset=".35" stop-color="#5b6473" stop-opacity=".04"/><stop offset="1" stop-color="#39404c" stop-opacity=".1"/></linearGradient>
 <radialGradient id="prx-in" cx=".5" cy=".1" r="1"><stop offset="0" stop-color="${s.light?'#e6efff':'#3a404b'}"/><stop offset=".45" stop-color="${s.light?'#7d8ba3':'#272b33'}"/><stop offset="1" stop-color="${s.light?'#2e3748':'#171a1f'}"/></radialGradient>
 <linearGradient id="prx-pl" x1="0" x2="1"><stop offset="0" stop-color="#9b7a3a"/><stop offset=".45" stop-color="#e3c27b"/><stop offset="1" stop-color="#96743a"/></linearGradient>
 <linearGradient id="prx-pr" x1="0" x2="1"><stop offset="0" stop-color="${sh(act.color,-.3)}"/><stop offset=".35" stop-color="${sh(act.color,.3)}"/><stop offset="1" stop-color="${sh(act.color,-.35)}"/></linearGradient>
 <linearGradient id="prx-gl" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset="1" stop-color="#fff" stop-opacity=".02"/></linearGradient>
 <pattern id="prx-cf" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#22252a"/><path d="M0 4h4v-4M4 8h4v-4" stroke="#3d424a" stroke-width="2.4" fill="none"/></pattern>
 <clipPath id="prx-dr"><rect x="66" y="432" width="368" height="380" rx="20"/></clipPath>
 <filter id="prx-bl" x="-20%" width="140%" y="-200%" height="500%"><feGaussianBlur stdDeviation="9"/></filter></defs>
 <ellipse cx="250" cy="860" rx="215" ry="10" fill="${act.color}" opacity=".45" filter="url(#prx-bl)"/>
 <!-- AMS -->
 <path d="M58 232V118Q58 66 112 60Q250 48 388 60Q442 66 442 118V232Z" fill="#262a32"/>
 ${s.trays.map(spool).join('')}
 <path d="M58 232V118Q58 66 112 60Q250 48 388 60Q442 66 442 118V232Z" fill="url(#prx-ld)" stroke="#79818e" stroke-width="2.5"/>
 <path d="M76 120Q76 82 116 76Q190 68 230 68L150 214H76Z" fill="#fff" opacity=".1"/>
 <path d="M46 214H454Q462 214 462 224V296Q462 318 440 318H60Q38 318 38 296V224Q38 214 46 214Z" fill="url(#prx-am)"/>
 <path d="M44 219H456" stroke="#fff" stroke-width="2" opacity=".9"/><rect x="215" y="206" width="70" height="12" rx="6" fill="#bfc4cc"/>
 ${s.trays.map((t,i)=>{const x=118+i*87;return `<rect x="${x-37}" y="234" width="74" height="62" rx="12" fill="#121824" stroke="${t.active?sh(t.color,.25):"#434d62"}" stroke-width="${t.active?4:1.5}"/><text x="${x}" y="260" text-anchor="middle" font-size="17" font-weight="700" fill="${t.empty?'#8b96ab':'#fff'}">${t.empty?'Tom':esc(t.type).slice(0,7)}</text><text x="${x}" y="283" text-anchor="middle" font-size="17" font-weight="600" fill="${t.remain<15?'#ff9a9a':'#b9c4d8'}">${t.empty||t.remain==null?'':t.remain+'%'}</text>${t.empty||t.remain!=null?'':`<circle cx="${x}" cy="277" r="8" fill="${t.color}" stroke="#8b96ab"/>`}`}).join('')}
 <!-- Printer -->
 <rect x="70" y="316" width="360" height="12" fill="#2a2d33"/>
 <path d="M44 326H456L474 350H26Z" fill="url(#prx-tp)"/><path d="M82 331H418L428 345H72Z" fill="#1b1e23" opacity=".75"/>
 <rect x="26" y="349" width="448" height="496" rx="22" fill="url(#prx-bd)"/>
 <rect x="26" y="349" width="448" height="66" rx="18" fill="url(#prx-hd)"/><path d="M36 351H464" stroke="#a3a8b1" stroke-width="2" opacity=".7"/>
 <rect x="50" y="358" width="122" height="52" rx="8" fill="#0d0f13" stroke="#5f656f" stroke-width="2"/>
 <text x="62" y="390" font-size="23" font-weight="700" fill="#fff">${s.busy?s.pct+"%":esc(s.screen||"Klar")}</text><rect x="62" y="397" width="98" height="5" rx="2.5" fill="#333943"/><rect x="62" y="397" width="${98*s.pct/100}" height="5" rx="2.5" fill="#57d38c"/><circle cx="153" cy="376" r="5" fill="${act.color}"/>
 <text x="446" y="393" text-anchor="end" font-size="17" font-weight="700" fill="#eef2f8" letter-spacing="1.5">BAMBU LAB</text>
 <rect x="56" y="422" width="388" height="400" rx="26" fill="#17191e"/>
 <g clip-path="url(#prx-dr)"><rect x="66" y="432" width="368" height="380" fill="url(#prx-in)"/>
 <path d="M66 432L112 470V712L66 772ZM434 432L388 470V712L434 772Z" fill="#14171c" opacity=".38"/><path d="M112 470H388V712H112Z" fill="#fff" opacity=".07"/>
 ${s.light?'<rect x="419" y="452" width="9" height="240" rx="4.5" fill="#f4f9ff"/><rect x="408" y="440" width="30" height="265" rx="15" fill="#cfe3ff" opacity=".75" filter="url(#prx-bl)"/><rect x="72" y="452" width="9" height="240" rx="4.5" fill="#f4f9ff"/><rect x="62" y="440" width="30" height="265" rx="15" fill="#cfe3ff" opacity=".75" filter="url(#prx-bl)"/>':''}
 <path d="M155 440V770M345 440V770" stroke="#c9ced6" stroke-width="5" opacity=".6"/>
 <path d="M66 812V776L118 738H382L434 776V812Z" fill="#23262c"/><path d="M84 774L128 740H372L416 774Z" fill="url(#prx-pl)"/><path d="M84 774H416V782H84Z" fill="#6f5526"/>
 ${s.model?`<image href="${s.model.src}" x="110" y="${774-s.model.box}" width="280" height="${s.model.box}"/>`:s.cover?`<clipPath id="prx-cv"><rect x="150" y="${768-H}" width="200" height="${H+10}"/></clipPath><image href="${s.cover}" x="150" y="578" width="200" height="200" opacity=".18"/><image href="${s.cover}" x="150" y="578" width="200" height="200" clip-path="url(#prx-cv)"/>`:s.mug?`<g><ellipse cx="250" cy="762" rx="62" ry="10" fill="#3a2a0c" opacity=".35"/>
 <path d="M302 ${top+34}q44 0 44 ${Math.max(0,H-62)/2+8}t-44 ${Math.max(0,H-62)/2+8}" fill="none" stroke="${sh(act.color,-.14)}" stroke-width="12"/>
 <path d="M194 ${top+14}V752Q194 764 250 764T306 752V${top+14}Z" fill="url(#prx-pr)"/><ellipse cx="250" cy="${top+14}" rx="56" ry="10" fill="${sh(act.color,.12)}"/><ellipse cx="250" cy="${top+14}" rx="46" ry="7" fill="${sh(act.color,-.45)}"/>
 ${Array.from({length:Math.floor((752-top-22)/6)},(_,i)=>`<path d="M194 ${top+24+i*6}Q250 ${top+40+i*6} 306 ${top+24+i*6}" fill="none" stroke="${sh(act.color,-.35)}" opacity=".28"/>`).join('')}</g>`:''}
 <g transform="translate(0 ${s.busy?Math.max(470,top-4)-672:-70})"><rect x="66" y="584" width="368" height="8" rx="4" fill="url(#prx-cf)"/><rect x="66" y="602" width="368" height="8" rx="4" fill="url(#prx-cf)"/>
 <g class="th"><rect x="176" y="552" width="72" height="92" rx="12" fill="#2c3037"/><rect x="176" y="552" width="72" height="92" rx="12" fill="none" stroke="#6a707b" stroke-width="2"/><rect x="186" y="562" width="52" height="38" rx="6" fill="url(#prx-cf)"/><circle cx="212" cy="620" r="13" fill="#14161a" stroke="#555b66" stroke-width="2"/><path d="M200 644H224L217 668H207Z" fill="#a9aeb7"/><path d="M207 668H217L213.500 684H210.500Z" fill="#e0b45a"/><path d="M212 552C212 500 300 480 330 434" stroke="#e9ecf1" stroke-width="5" fill="none" opacity=".75"/></g></g></g>
 <path d="M66 452Q66 432 86 432H250L128 812H86Q66 812 66 792Z" fill="url(#prx-gl)" opacity=".5"/><path d="M290 432H330L208 812H168Z" fill="#fff" opacity=".06"/>
 <rect x="66" y="432" width="368" height="380" rx="20" fill="none" stroke="#6b717c" stroke-width="2"/>
 <text x="88" y="792" font-size="25" font-weight="300" fill="#fff" opacity=".9" letter-spacing="1">X1</text><text x="122" y="792" font-size="12" fill="#fff" opacity=".75" letter-spacing="2">CARBON</text><rect x="418" y="590" width="10" height="66" rx="5" fill="#dfe3e9" opacity=".85"/>
 <rect x="52" y="845" width="46" height="13" rx="5" fill="#1b1d21"/><rect x="402" y="845" width="46" height="13" rx="5" fill="#1b1d21"/></svg>`}
  /* eslint-enable */

  /* ---------- 3D-modellen ---------- */
  // model = { n, size: [x, y, z] i mm, layers: [[z, [[x, y, x, y, …], …]], …] } i tiendedele mm med midten i 0 (pi/bambu-sync)
  const shade = (c, k) => {
    const n = parseInt(c.slice(1), 16);
    return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(Math.max(0, Math.min(255, k < 0 ? v * (1 + k) : v + (255 - v) * k)))).join()})`;
  };
  const STEPS = 16;
  // Hvor meget plads modellen fylder ved en given vinkel
  function fit(model, { yaw, tilt, w, h, spin }) {
    const [sx, sy, sz] = model.size; const c = Math.abs(Math.cos(yaw)); const s = Math.abs(Math.sin(yaw));
    const r = Math.hypot(sx, sy);
    const wide = Math.max(1, spin ? r : sx * c + sy * s); const deep = spin ? r : sx * s + sy * c;
    const scale = Math.min(w / wide, h / Math.max(1, sz * Math.cos(tilt) + deep * Math.sin(tilt)));
    return { scale, deep: deep * Math.sin(tilt) * scale, tall: sz * Math.cos(tilt) * scale };
  }
  // Tegn lagene nedefra og op. Hvert lag dækker det, der ligger bagved, så modellen ser massiv ud.
  function drawModel(ctx, model, o) {
    const { yaw = -0.6, tilt = 0.45, color = '#98d6b1', part = 1, w, h, spin = false } = o;
    const pad = 6; const f = fit(model, { yaw, tilt, w: w - 2 * pad, h: h - 2 * pad, spin });
    const k = f.scale / 10; const cy = Math.cos(yaw); const sy = Math.sin(yaw); const st = Math.sin(tilt); const ct = Math.cos(tilt);
    const baseY = h - pad - f.deep / 2; const midX = w / 2;
    const L = model.layers; const upto = Math.max(1, Math.round(L.length * Math.max(0, Math.min(1, part))));
    const gap = (f.scale * model.size[2] * ct) / L.length;
    const colors = Array.from({ length: STEPS }, (_, i) => shade(color, -0.5 + (0.85 * i) / (STEPS - 1)));
    const top = shade(color, 0.16);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    L.forEach(([z, lines], li) => {
      const ghost = li >= upto;
      if (ghost && (!o.ghost || li % 4)) return;
      const zy = baseY - z * k * ct;
      const at = (p, i) => [midX + (p[i] * cy - p[i + 1] * sy) * k, zy - (p[i] * sy + p[i + 1] * cy) * k * st];
      const pts = lines.map((p) => { const out = []; for (let i = 0; i < p.length; i += 2) out.push(at(p, i)); return out; });
      if (ghost) {
        ctx.strokeStyle = color; ctx.globalAlpha = 0.16; ctx.lineWidth = 1; ctx.beginPath();
        pts.forEach((q) => q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))));
        ctx.stroke(); ctx.globalAlpha = 1; return;
      }
      ctx.fillStyle = top; ctx.beginPath();
      pts.forEach((q) => { q.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); });
      ctx.fill('evenodd');
      // Væggene får lys efter den retning, de vender
      const buckets = Array.from({ length: STEPS }, () => []);
      pts.forEach((q) => { for (let i = 1; i < q.length; i++) {
        const dx = q[i][0] - q[i - 1][0]; const dy = (q[i][1] - q[i - 1][1]) / st; const n = Math.hypot(dx, dy) || 1;
        buckets[Math.round(((1 + (dx * 0.45 + dy * 0.9) / n) / 2) * (STEPS - 1))].push(q[i - 1], q[i]);
      } });
      ctx.lineWidth = Math.max(1, gap + 0.6);
      buckets.forEach((b, i) => { if (!b.length) return; ctx.strokeStyle = colors[i]; ctx.beginPath(); for (let j = 0; j < b.length; j += 2) { ctx.moveTo(b[j][0], b[j][1]); ctx.lineTo(b[j + 1][0], b[j + 1][1]); } ctx.stroke(); });
    });
    return f;
  }
  // Modellen som billede til kammeret i tegningen
  function modelImage(model, color, part) {
    const box = 200; const c = document.createElement('canvas'); c.width = 560; c.height = box * 2;
    const ctx = c.getContext('2d'); ctx.scale(2, 2);
    const o = { yaw: -0.5, tilt: 0.3, color, part, w: 280, h: box };
    const f = drawModel(ctx, model, o);
    return { src: c.toDataURL('image/png'), box, h: f.tall * part + f.deep / 2 };
  }

  window.PrinterArt = { x1c, drawModel, modelImage, fit };
})();
