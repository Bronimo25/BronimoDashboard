/* Højtidstemaer: egne tegninger, farver og datoer. Selvstændig fil, så den kan bruges i dashboardet. */
window.Hoejtider = (() => {
  // Figurer: [bredde, højde, svg]. Alle står på bunden af deres felt.
  const c = (x, y, r, f, o = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" ${o}/>`;
  const p = (d, f, o = '') => `<path d="${d}" fill="${f}" ${o}/>`;
  const l = (d, s, w = 3, o = '') => `<path d="${d}" fill="none" stroke="${s}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${o}/>`;
  const q = (x, y, w, h, f, r = 0, o = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}" ${o}/>`;
  const e = (x, y, a, b, f, o = '') => `<ellipse cx="${x}" cy="${y}" rx="${a}" ry="${b}" fill="${f}" ${o}/>`;
  const heart = (x, y, s, f) => p('M0 -4C-4 -13-17 -11-17 -1C-17 8-6 13 0 19C6 13 17 8 17 -1C17 -11 4 -13 0 -4Z', f, `transform="translate(${x} ${y}) scale(${s})"`);
  const eyes = (x, y, d, r = 2.6, f = '#2b2f3a') => c(x - d, y, r, f) + c(x + d, y, r, f);
  const cheeks = (x, y, d, f = '#f6a5a0') => e(x - d, y, 4, 2.6, f, 'opacity=".7"') + e(x + d, y, 4, 2.6, f, 'opacity=".7"');
  const flag = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})">${q(0, 0, 30, 21, '#d8354a', 1.5)}${q(9, 0, 4, 21, '#fff')}${q(0, 8.5, 30, 4, '#fff')}</g>`;
  const balloon = (x, y, r, f, by) => l(`M${x} ${y + r}Q${x + 5} ${(y + by) / 2} ${x} ${by}`, '#9aa3b5', 1.6) + e(x, y, r * .86, r, f) + p(`M${x - 4} ${y + r + 4}L${x} ${y + r - 2}L${x + 4} ${y + r + 4}Z`, f) + e(x - r * .32, y - r * .36, r * .15, r * .26, '#fff', 'opacity=".55"');

  const F = {
    gran: [110, 160, q(49, 138, 12, 22, '#8a5f43', 2) + p('M55 84L101 142Q55 152 9 142Z', '#3f8f5f') + p('M55 52L92 104Q55 113 18 104Z', '#4aa06d') + p('M55 20L82 68Q55 76 28 68Z', '#59b37d')
      + l('M31 66Q55 78 78 60M22 102Q58 116 88 97M14 139Q60 154 97 135', '#f6dd98', 2.6) + [[45, 52, '#ef7f78'], [66, 90, '#f6c667'], [38, 94, '#8dbcf2'], [54, 126, '#ef7f78'], [80, 128, '#f6c667'], [27, 131, '#c79df0']].map(([x, y, f]) => c(x, y, 5, f)).join('')
      + p('M55 4l4.6 9.6 10.4 1.4-7.6 7.3 1.9 10.4L55 27.7l-9.3 5 1.9-10.4-7.6-7.3 10.4-1.4z', '#f8cf63')],
    nisse: [74, 130, e(25, 125, 13, 6, '#5d4636') + e(49, 125, 13, 6, '#5d4636') + p('M14 122Q12 78 37 74Q62 78 60 122Z', '#8fa0b8') + q(13, 104, 48, 7, '#5d4636', 3) + q(31, 102, 12, 11, '#f6cf6a', 2)
      + p('M37 6Q52 22 61 62L13 62Q20 24 37 6Z', '#dd5650') + p('M37 6Q20 24 13 62L24 62Q24 30 37 6Z', '#c5453f') + c(37, 8, 7, '#fff') + p('M15 64Q10 104 37 108Q64 104 59 64Q37 54 15 64Z', '#fff') + c(37, 69, 7.5, '#f3b998') + q(9, 57, 56, 10, '#fff', 5)],
    snemand: [90, 138, c(45, 104, 34, '#fff') + c(45, 104, 34, '#dfe9f5', 'opacity=".55"') + c(41, 101, 30, '#fff') + l('M18 76L2 60M5 69L2 60L11 60M71 76L87 58M79 60L87 58L87 67', '#8a5f43', 3.4) + c(45, 52, 23, '#fff') + e(45, 32, 26, 5, '#39435c') + q(29, 4, 32, 29, '#39435c', 4) + q(29, 23, 32, 6, '#dd5650')
      + eyes(45, 49, 8) + p('M44 52L64 58L44 59Z', '#f2994f') + cheeks(45, 61, 15) + p('M24 68Q45 80 66 68L67 77Q45 89 23 77Z', '#4aa06d') + q(56, 76, 10, 24, '#4aa06d', 3) + c(45, 96, 3, '#39435c') + c(45, 110, 3, '#39435c')],
    hus: [190, 168, q(132, 26, 20, 44, '#a5564d') + q(128, 20, 28, 10, '#fff', 4) + q(26, 78, 138, 90, '#c96a5d') + l('M26 94H164M26 110H164M26 126H164M26 142H164M26 156H164', '#b65a4f', 1.6) + p('M95 14L184 84L170 96L95 38L20 96L6 84Z', '#fff') + p('M95 36L160 86L30 86Z', '#b65a4f')
      + c(95, 66, 11, '#ffe39a', 'stroke="#fff" stroke-width="4"') + [40, 120].map((x) => q(x, 104, 30, 30, '#ffe39a', 2, 'stroke="#fff" stroke-width="4"') + l(`M${x + 15} 104v30M${x} 119h30`, '#fff', 3) + q(x - 4, 134, 38, 6, '#fff', 3)).join('') + q(81, 112, 28, 56, '#3f7d5b', 3, 'stroke="#fff" stroke-width="4"') + c(95, 128, 7.5, 'none', 'stroke="#8fd0a5" stroke-width="4.5"') + p('M95 133l-5 6h10z', '#dd5650') + c(103, 145, 2, '#f6cf6a')],
    gave: [64, 62, q(6, 22, 52, 40, '#7fb2ee', 4) + q(2, 15, 60, 14, '#9ac5f6', 4) + q(27, 15, 10, 47, '#fff') + p('M32 15Q12 -4 9 7Q9 16 32 15ZM32 15Q52 -4 55 7Q55 16 32 15Z', '#fff') + c(32, 14, 4.5, '#e6ecf6')],
    flaske: [60, 150, p('M22 40Q22 60 12 72Q8 78 8 90V142Q8 150 16 150H44Q52 150 52 142V90Q52 78 48 72Q38 60 38 40Z', '#4a8d68') + p('M14 90Q14 76 20 70V146H16Q14 146 14 142Z', '#6fb18b', 'opacity=".7"') + q(20, 16, 20, 30, '#f2cb6b', 4) + q(18, 42, 24, 8, '#dcae45', 3) + q(8, 96, 44, 34, '#fff6df', 2) + heart(30, 111, .55, '#dcae45') + e(30, 15, 11, 6, '#d9a877')],
    glas: [70, 104, [[20, -7], [50, 7]].map(([x, r]) => `<g transform="rotate(${r} ${x} 100)">${p(`M${x - 11} 14Q${x - 12} 60 ${x} 64Q${x + 12} 60 ${x + 11} 14Z`, '#dcebf8', 'opacity=".8"')}${p(`M${x - 11.4} 28Q${x - 11} 59 ${x} 62Q${x + 11} 59 ${x + 11.4} 28Z`, '#f7d98a')}${c(x - 3, 44, 1.8, '#fff')}${c(x + 4, 36, 1.8, '#fff')}${c(x + 1, 52, 1.5, '#fff')}${l(`M${x} 64V98M${x - 10} 100H${x + 10}`, '#b9cbe0', 3.4)}</g>`).join('')],
    krans: [96, 126, [[48, 44], [41, 38], [34, 32], [27, 26], [20, 20], [13, 14]].map(([, w], i) => { const y = 112 - i * 15; return q(48 - w, y, w * 2, 14, i % 2 ? '#d99a58' : '#e3a968', 7) + l(`M${48 - w + 6} ${y + 5}` + Array.from({ length: Math.floor((w * 2 - 12) / 10) }, () => 'q2.5 7 5 0q2.5-7 5 0').join(''), '#fff', 2.2); }).join('') + l('M48 38V8', '#8b93a5', 2) + flag(48, 6, .8)],
    taarn: [92, 210, q(16, 78, 60, 132, '#c9785f') + l('M16 176H76M16 150H76', '#b0634d', 3) + [28, 46, 64].map((x) => q(x - 4, 158, 8, 14, '#ffe39a', 4) + q(x - 4, 184, 8, 14, '#ffe39a', 4)).join('') + q(10, 72, 72, 10, '#b0634d', 2) + c(46, 114, 25, '#fff') + c(46, 114, 25, 'none', 'stroke="#f2cb6b" stroke-width="5"') + l('M46 114V97M46 114L44 101', '#39435c', 3.6) + [0, 90, 180, 270].map((a) => `<rect x="45" y="93" width="2" height="5" fill="#39435c" transform="rotate(${a} 46 114)"/>`).join('') + p('M18 72L30 44H62L74 72Z', '#6fa892') + q(34, 30, 24, 16, '#c9785f') + p('M31 31L46 2L61 31Z', '#6fa892') + c(46, 3, 3.5, '#f2cb6b')],
    ballon: [88, 150, balloon(28, 42, 25, '#f48fae', 148) + balloon(64, 54, 22, '#86b9f6', 148) + balloon(44, 26, 24, '#f6cf6a', 148)],
    toende: [104, 132, p('M20 30Q4 78 20 130H84Q100 78 84 30Z', '#c98f5a') + l('M38 30Q28 78 38 130M66 30Q76 78 66 130', '#a8723f', 2.5) + e(52, 30, 32, 8, '#e0ad78') + q(13, 48, 78, 9, '#8792a8', 3) + q(13, 106, 78, 9, '#8792a8', 3) + `<g fill="#353b4e">${p('M34 98Q34 78 52 78Q70 78 70 98Z', '#353b4e')}${c(52, 74, 13, '#353b4e')}${p('M40 70L40 55L51 63ZM64 70L64 55L53 63Z', '#353b4e')}</g>` + eyes(52, 73, 5, 2.4, '#f6cf6a') + [['#f48fae', 24], ['#86b9f6', 52], ['#f6cf6a', 80]].map(([f, x]) => l(`M${x} 26q-7-9 1-15q7-5 1-11`, f, 4)).join('')],
    ris: [86, 138, [-26, -14, 0, 14, 26].map((a) => l(`M43 134Q${43 + a * .4} 80 ${43 + a * 1.35} ${18 + Math.abs(a) * .5}`, '#9a6b48', 3)).join('') + [[10, 30, '#f48fae'], [26, 20, '#f6cf6a'], [43, 14, '#86b9f6'], [60, 22, '#90d083'], [76, 32, '#c79df0'], [22, 52, '#86b9f6'], [64, 54, '#f48fae'], [43, 42, '#f8b487'], [36, 70, '#90d083'], [54, 74, '#f6cf6a']].map(([x, y, f]) => p(`M${x} ${y}l-9-6v12zM${x} ${y}l9-6v12z`, f) + c(x, y, 2.8, '#fff')).join('') + q(35, 100, 16, 9, '#dd5650', 4) + l('M40 109l-7 16M46 109l7 16', '#dd5650', 4)],
    bolle: [92, 66, e(46, 54, 42, 12, '#d9924e') + p('M6 44Q12 58 24 50Q34 60 46 51Q58 60 68 50Q80 58 86 44Z', '#fff6e6') + p('M5 44Q8 8 46 8Q84 8 87 44Q46 54 5 44Z', '#e9ae6b') + p('M20 22Q26 6 46 6Q68 6 73 22Q76 34 66 30Q60 40 52 30Q44 42 36 30Q26 40 20 22Z', '#8a5440') + [[34, 16], [48, 22], [60, 15], [42, 12]].map(([x, y], i) => q(x, y, 7, 2.6, ['#f48fae', '#f6cf6a', '#86b9f6', '#90d083'][i], 1.3, `transform="rotate(${i * 50} ${x} ${y})"`)).join('')],
    kat: [84, 104, l('M66 92Q88 84 78 58', '#353b4e', 8) + p('M16 104Q12 58 40 56Q68 58 64 104Z', '#353b4e') + c(40, 40, 25, '#353b4e') + p('M17 36L16 6L37 20ZM63 36L64 6L43 20Z', '#353b4e') + p('M21 24L20.5 13L29 19ZM59 24L59.5 13L51 19Z', '#f6a5b8') + e(31, 39, 5.5, 6.5, '#f6d56f') + e(49, 39, 5.5, 6.5, '#f6d56f') + e(31, 39, 2, 5.5, '#23283a') + e(49, 39, 2, 5.5, '#23283a') + p('M37 47h6l-3 4z', '#f6a5b8') + l('M40 51q-3 5-7 3M40 51q3 5 7 3', '#a4abc0', 1.6)],
    hjerteballon: [66, 150, l('M33 66Q42 106 33 150', '#b98a9a', 1.8) + heart(33, 32, 1.8, '#f0708f') + e(19, 22, 4, 7, '#fff', 'opacity=".5" transform="rotate(-35 19 22)"')],
    rose: [60, 132, l('M30 50Q34 92 30 132', '#4f9a68', 4) + p('M31 96Q10 94 8 76Q28 76 31 96ZM31 84Q52 84 54 64Q36 66 31 84Z', '#66b581') + c(30, 30, 22, '#e35d78') + p('M30 52Q6 50 8 24Q22 30 30 52ZM30 52Q54 50 52 24Q38 30 30 52Z', '#cf4664') + l('M22 24Q30 12 38 22Q40 32 30 32Q25 30 29 25', '#fbd0da', 2.6)],
    brev: [96, 72, q(2, 10, 92, 62, '#fff3f4', 7) + p('M4 14L48 50L92 14Q90 10 86 10H10Q6 10 4 14Z', '#fbd9df') + l('M4 68L38 40M92 68L58 40', '#f4bfca', 2) + heart(48, 44, .9, '#e35d78')],
    hjertetrae: [130, 168, p('M58 168Q62 130 60 96H70Q68 130 72 168Z', '#a87558') + l('M64 118Q46 104 38 84M66 110Q84 98 92 78', '#a87558', 6) + [[65, 30, 1.5, '#f0708f'], [34, 50, 1.3, '#f7a3b8'], [96, 48, 1.3, '#f7a3b8'], [48, 76, 1.15, '#e35d78'], [84, 78, 1.15, '#e35d78'], [18, 78, .9, '#f0708f'], [113, 76, .9, '#f0708f'], [65, 64, 1.1, '#fbc6d2'], [40, 22, .7, '#e35d78'], [91, 20, .7, '#e35d78']].map((h) => heart(...h)).join('')],
    hare: [86, 146, c(70, 126, 9, '#fff') + e(42, 118, 27, 28, '#d9c1a8') + e(42, 124, 16, 20, '#fff8ef') + e(30, 26, 8, 27, '#d9c1a8', 'transform="rotate(-7 30 26)"') + e(54, 26, 8, 27, '#d9c1a8', 'transform="rotate(12 54 26)"') + e(30, 28, 4, 19, '#f6b8bf', 'transform="rotate(-7 30 28)"') + e(54, 28, 4, 19, '#f6b8bf', 'transform="rotate(12 54 28)"') + c(42, 70, 25, '#d9c1a8') + eyes(42, 67, 10, 3) + cheeks(42, 77, 16) + p('M38.5 74h7l-3.5 4z', '#e5808c') + l('M42 78v4M42 82q-4 3-7 0M42 82q4 3 7 0', '#8d6f5b', 1.8) + e(26, 142, 13, 5, '#cbb094') + e(58, 142, 13, 5, '#cbb094')],
    kylling: [80, 96, l('M32 84v10M26 95h12M48 84v10M42 95h12', '#f2994f', 3.4) + e(40, 56, 30, 31, '#f9d766') + l('M40 26q-4-9-11-9M40 26q0-10 4-15M40 26q6-7 12-7', '#f9d766', 4) + e(12, 58, 8, 13, '#f3c748', 'transform="rotate(18 12 58)"') + e(68, 58, 8, 13, '#f3c748', 'transform="rotate(-18 68 58)"') + eyes(40, 48, 11, 3.2) + cheeks(40, 58, 18) + p('M33 54h14l-7 9z', '#f2994f')],
    aeg: [66, 84, p('M33 4C52 4 62 34 62 52C62 72 49 82 33 82C17 82 4 72 4 52C4 34 14 4 33 4Z', '#b9a0ee') + p('M5.5 41L12 34L20 43L28 34L36 43L44 34L52 43L59 35Q62 44 62 52L61.5 58L52 52L44 61L36 52L28 61L20 52L12 61L4.3 56Q4 48 5.5 41Z', '#fbe08c') + [[22, 20], [33, 15], [44, 20], [20, 70], [33, 74], [46, 70]].map(([x, y]) => c(x, y, 3.4, '#fff')).join('')],
    paaskelilje: [70, 128, l('M35 52Q31 92 35 128', '#5aa56f', 4) + p('M34 128Q8 104 12 70Q30 90 34 128ZM36 128Q62 108 60 76Q42 94 36 128Z', '#6fbb84') + [0, 60, 120, 180, 240, 300].map((a) => `<ellipse cx="35" cy="17" rx="9" ry="16" fill="#fbdc62" transform="rotate(${a} 35 34)"/>`).join('') + c(35, 34, 11.5, '#f4a94a') + c(35, 34, 6.5, '#dd8530')],
    parasol: [150, 150, l('M76 22L66 150', '#c9a27a', 5) + p('M4 66Q12 12 78 10Q142 18 146 78Q128 60 112 75Q94 56 76 70Q58 52 40 68Q22 52 4 66Z', '#f6f8fb') + p('M78 10Q40 14 40 68Q22 52 4 66Q12 12 78 10ZM78 10Q112 20 112 75Q94 56 76 70Q72 30 78 10Z', '#ef8077') + c(78, 9, 4, '#f6cf6a')],
    is: [56, 118, p('M10 52H46L28 118Z', '#e3a968') + l('M16 62L38 84M24 54L42 72M40 62L20 84M31 54L14 70', '#c98a4b', 1.8) + c(17, 42, 14, '#f7a3b8') + c(39, 42, 14, '#9fdcc0') + c(28, 24, 16, '#fff1c9') + c(28, 7, 5, '#dd5650') + p('M6 48q6 8 11 0q6 9 11 1q6 8 11-1q6 8 11-1v8H7z', '#fbe6ef')],
    bold: [64, 64, c(32, 32, 30, '#fff') + p('M32 32L32 2A30 30 0 0 1 58 17Z', '#ef8077') + p('M32 32L58 47A30 30 0 0 1 32 62Z', '#86b9f6') + p('M32 32L6 47A30 30 0 0 1 6 17Z', '#f6cf6a') + c(32, 32, 6, '#fff') + e(20, 14, 5, 3, '#fff', 'opacity=".7"')],
    fyr: [86, 190, p('M26 60L18 190H68L60 60Z', '#fff') + p('M23.5 100L21.7 130H64.3L62.5 100ZM26 60L24.7 80H61.3L60 60ZM20 156L18 190H68L66 156Z', '#e2675f') + q(20, 52, 46, 8, '#4a556e', 3) + q(28, 30, 30, 22, '#ffe79f') + l('M38 30v22M48 30v22', '#4a556e', 2.5) + p('M24 31Q43 6 62 31Z', '#e2675f') + c(43, 15, 4, '#4a556e') + q(37, 168, 12, 22, '#4a556e', 6)],
    baad: [120, 120, l('M58 92V8', '#a87558', 4) + p('M62 10Q104 50 106 80H62Z', '#fff') + p('M53 22Q22 54 18 80H53Z', '#86b9f6') + p('M6 90H114Q104 116 86 118H34Q14 114 6 90Z', '#d98b5f') + q(8, 90, 104, 7, '#fff', 3)],
    graeskar: [96, 86, p('M44 22Q42 8 54 2L60 8Q54 12 55 22Z', '#5d9a63') + e(24, 54, 21, 30, '#e98232') + e(72, 54, 21, 30, '#e98232') + e(48, 54, 26, 32, '#f59a44') + p('M26 48L35 34L42 48ZM54 48L61 34L70 48ZM44 56h8l-4-7z', '#ffe38d') + p('M22 60Q48 74 74 60Q70 78 58 79L55 72L48 74L44 81Q28 80 22 60Z', '#ffe38d')],
    spoegelse: [82, 110, p('M8 104V46Q8 6 41 6Q74 6 74 46V104Q66 94 58 104Q50 112 41 103Q32 112 24 104Q16 94 8 104Z', '#fff') + p('M8 104V46Q8 20 24 11Q16 30 18 98Q13 97 8 104Z', '#dfe3f6') + e(31, 42, 5, 7, '#353b4e') + e(51, 42, 5, 7, '#353b4e') + e(41, 60, 6, 8, '#353b4e') + cheeks(41, 54, 20)],
    spoeghus: [180, 200, p('M30 200V96H80V200ZM76 200V70H138V200ZM134 200V110H164V200Z', '#5b5180') + p('M20 98L55 54L90 98ZM66 74L107 14L148 74ZM128 114L149 84L172 114Z', '#3d3560') + l('M107 14V0M107 3h12', '#3d3560', 4) + [[46, 116], [46, 150], [98, 92], [114, 92], [144, 130]].map(([x, y]) => q(x, y, 15, 21, '#ffd77a', 7) + l(`M${x + 7.5} ${y}v21M${x} ${y + 11}h15`, '#5b5180', 2)).join('') + p('M94 200V160Q107 142 120 160V200Z', '#2d2749') + c(115, 180, 2.5, '#ffd77a')],
    lagkage: [124, 124, e(62, 118, 58, 6, '#cfd7e4') + q(12, 84, 100, 32, '#f3c98e', 7) + q(12, 96, 100, 7, '#f0708f') + q(20, 56, 84, 32, '#f3c98e', 7) + q(20, 70, 84, 6, '#fff') + p('M18 62Q18 48 30 48H94Q106 48 106 62Q100 74 94 62Q88 76 80 63Q72 78 64 63Q56 76 48 63Q40 76 32 63Q24 74 18 62Z', '#fff') + [34, 90].map((x) => l(`M${x} 48V24`, x < 50 ? '#86b9f6' : '#f48fae', 5) + p(`M${x} 6q7 10 0 15q-7-5 0-15z`, '#f8b94d')).join('') + l('M62 48V6', '#8b93a5', 2.5) + flag(62, 6, 1) + [46, 78].map((x) => c(x, 46, 6, '#dd5650')).join('')],
    flagstang: [90, 230, q(18, 8, 5, 222, '#f7f9fc', 2, 'stroke="#98a3b8" stroke-width="1.4"') + c(20.5, 7, 6, '#f2cb6b') + p('M24 18Q40 12 54 19T86 17V66Q70 72 54 66T24 68Z', '#d8354a') + p('M41 15.5Q45 15 49 17V65.5L41 64.8Z', '#fff') + p('M24 38Q40 32 54 39T86 37V46Q70 52 54 47T24 48Z', '#fff')],
  };
  // Flettet julehjerte: to halvdele, rød og hvid, flettet på midten
  F.julehjerte = [104, 92, `<g transform="translate(52 88) rotate(-45)">${p('M0 -44V0H44V0H66A22 22 0 0 0 66 -44Z'.replace('H44V0', ''), '#dd5650')}${p('M0 0H44V-66A22 22 0 0 0 0 -66Z', '#fff')}${[0, 1, 2].map((i) => [0, 1, 2].map((j) => (i + j) % 2 ? '' : q(i * 14.67, -44 + j * 14.67, 14.67, 14.67, '#dd5650')).join('')).join('')}</g>`];

  // Hatte til ugedagen øverst til venstre
  const H = {
    nissehue: [70, 54, p('M8 44Q14 8 46 6Q62 8 62 26Q50 16 48 22Q58 32 58 44Z', '#dd5650') + c(62, 28, 7, '#fff') + q(2, 40, 62, 12, '#fff', 6, 'stroke="#dfe5ee" stroke-width="1"')],
    festhat: [54, 60, p('M27 8L48 56H6Z', '#86b9f6') + p('M19.4 25L35 26L39 35L15 35ZM10.5 46L44 46L48 56H6Z', '#f6cf6a') + c(27, 8, 7, '#f48fae')],
    kattehat: [60, 44, l('M8 42Q10 22 30 22Q50 22 52 42', '#353b4e', 5) + p('M7 34L6 2L28 22ZM53 34L54 2L32 22Z', '#353b4e') + p('M12 22L10.5 10L20 18ZM48 22L49.5 10L40 18Z', '#f6a5b8')],
    hjerter: [64, 48, l('M8 48Q32 26 56 48M18 38L12 20M46 38L52 20', '#cf4664', 3) + heart(12, 14, .75, '#f0708f') + heart(52, 14, .75, '#f0708f')],
    oerer: [60, 62, e(18, 32, 9, 29, '#d9c1a8', 'transform="rotate(-10 18 32)"') + e(42, 32, 9, 29, '#d9c1a8', 'transform="rotate(14 42 32)"') + e(18, 34, 4.5, 20, '#f6b8bf', 'transform="rotate(-10 18 34)"') + e(42, 34, 4.5, 20, '#f6b8bf', 'transform="rotate(14 42 34)"')],
    straahat: [84, 40, e(42, 31, 41, 8, '#e9c27c') + p('M18 30Q18 4 42 4Q66 4 66 30Z', '#f2d292') + q(18, 21, 48, 8, '#ef8077')],
    heksehat: [84, 66, e(42, 57, 41, 8, '#3d3560') + p('M18 56Q32 30 36 6Q52 2 62 16Q52 14 50 20Q58 40 66 56Z', '#4c4378') + p('M21 50L24.5 42H59.5L63 50Z', '#f59a44') + q(36, 40, 12, 12, 'none', 2, 'stroke="#ffe38d" stroke-width="3"')],
  };
  const svg = ([w, h, s], cls = '', st = '') => `<svg class="${cls}" style="${st}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${s}</svg>`;

  // Farver pr. tema, i lys og mørk udgave. g = farveskær øverst, fill/on = valgt knap, jord = det figurerne står på.
  // scene: [figur, venstre %, højde i rem]. De yderste ses altid ved siden af menuen.
  const T = {
    standard: { navn: 'Standard', tekst: 'Resten af året', lys: { bg: '#eef1f5', g1: '#e3e1f6', g2: '#d8e8f6', card: '#ffffff', fill: '#a9c5f5', on: '#1f3c73' }, moerk: { bg: '#151a23', g1: '#232743', g2: '#1b2f42', card: '#222a36', fill: '#a9c5f5', on: '#14284f' } },
    nytaar: { navn: 'Nytår', hat: 'festhat', fald: 'konfetti', kaede: 'vimpel', kf: ['#f6cf6a', '#86b9f6', '#f48fae', '#c79df0'], vis: ['flaske', 'krans', 'taarn', 'ballon'],
      lys: { bg: '#e9e8f7', g1: '#d5d0f5', g2: '#fbe9bf', card: '#fffefb', fill: '#f4d27c', on: '#4f3a05', jord: '#cfcbee' }, moerk: { bg: '#12132b', g1: '#2f2a66', g2: '#45351a', card: '#1e2044', fill: '#f4d27c', on: '#3c2c03', jord: '#2b2c5c' },
      scene: [['ballon', 1, 12], ['flaske', 6.5, 9], ['glas', 20, 7], ['krans', 31, 9], ['taarn', 46, 16], ['glas', 61, 7], ['flaske', 72, 9.5], ['krans', 90.5, 8], ['ballon', 95, 12]] },
    fastelavn: { navn: 'Fastelavn', hat: 'kattehat', fald: 'konfetti', kaede: 'vimpel', kf: ['#f48fae', '#f6cf6a', '#90d083', '#86b9f6', '#c79df0'], vis: ['toende', 'ris', 'bolle', 'kat'],
      lys: { bg: '#fdf0dc', g1: '#fbd5de', g2: '#d3e7fb', card: '#fffefa', fill: '#f8bd8b', on: '#5b2e0a', jord: '#f2d8ad' }, moerk: { bg: '#231a26', g1: '#4b2440', g2: '#1f3450', card: '#332739', fill: '#f8bd8b', on: '#4a2405', jord: '#4a3647' },
      scene: [['ris', 1, 11], ['kat', 7, 7], ['bolle', 21, 4.5], ['toende', 32, 11], ['ris', 46, 11], ['toende', 59, 11], ['bolle', 73, 4.5], ['kat', 89, 7.5], ['ris', 94.5, 11]] },
    valentin: { navn: 'Valentinsdag', hat: 'hjerter', fald: 'hjerte', kaede: 'hjerte', kf: ['#f0708f', '#fbc6d2', '#e35d78'], vis: ['hjerteballon', 'rose', 'brev', 'hjertetrae'],
      lys: { bg: '#fbe9ed', g1: '#f9cdd7', g2: '#f3dcf3', card: '#fffdfd', fill: '#f7a9bb', on: '#6a1730', jord: '#f5c3cf' }, moerk: { bg: '#26121b', g1: '#5a1d35', g2: '#3a1f46', card: '#391d2a', fill: '#f7a9bb', on: '#551026', jord: '#56293b' },
      scene: [['hjertetrae', .5, 12], ['rose', 8.5, 8], ['hjerteballon', 21, 12], ['brev', 31, 4.5], ['hjertetrae', 45, 15], ['brev', 62, 4.5], ['hjerteballon', 74, 12], ['rose', 89, 8], ['hjertetrae', 93, 12]] },
    paaske: { navn: 'Påske', hat: 'oerer', fald: 'blad', kaede: 'aeg', kf: ['#b9a0ee', '#fbe08c', '#9fdcc0', '#f7a3b8', '#8dbcf2'], vis: ['hare', 'kylling', 'aeg', 'paaskelilje'],
      lys: { bg: '#f8f4da', g1: '#e2d6f8', g2: '#d5efdb', card: '#fffffb', fill: '#f5d86c', on: '#4b3a02', jord: '#b5dcac' }, moerk: { bg: '#1f1b31', g1: '#43346f', g2: '#24422f', card: '#2d2745', fill: '#f5d86c', on: '#3d2f02', jord: '#3a5f43' },
      scene: [['paaskelilje', 1, 9.5], ['hare', 5.5, 10], ['aeg', 20, 5], ['kylling', 28, 7], ['paaskelilje', 38, 9], ['hare', 47, 12], ['aeg', 58, 5.5], ['kylling', 67, 7], ['paaskelilje', 77, 9], ['aeg', 89.5, 6], ['hare', 94, 10.5]] },
    sommer: { navn: 'Sommer', hat: 'straahat', fald: '', kaede: 'dannebrog', kf: ['#d8354a'], vis: ['parasol', 'is', 'fyr', 'baad'],
      lys: { bg: '#e2f3f8', g1: '#c9e9f6', g2: '#fdebb9', card: '#ffffff', fill: '#8fd3de', on: '#093f4b', jord: '#f3dfae' }, moerk: { bg: '#0e2531', g1: '#14475a', g2: '#4b3c1c', card: '#173746', fill: '#8fd3de', on: '#05323c', jord: '#6a5b3c' },
      scene: [['parasol', .5, 11], ['bold', 9.5, 4], ['baad', 22, 9], ['is', 35, 8], ['parasol', 46, 12.5], ['bold', 60, 4.2], ['baad', 70, 9], ['is', 88.5, 8], ['fyr', 93.5, 14]] },
    halloween: { navn: 'Halloween', hat: 'heksehat', fald: 'flagermus', kaede: 'graeskar', kf: ['#f59a44'], vis: ['graeskar', 'spoegelse', 'spoeghus', 'kat'],
      lys: { bg: '#f8e6d3', g1: '#f8c999', g2: '#dccdf0', card: '#fffdfa', fill: '#f7ac63', on: '#552504', jord: '#cbb4d8' }, moerk: { bg: '#1a1226', g1: '#5a2c12', g2: '#38225c', card: '#291e3a', fill: '#f7ac63', on: '#451d02', jord: '#3c2b57' },
      scene: [['graeskar', 1, 7], ['spoegelse', 7.5, 9], ['kat', 21, 7], ['graeskar', 31, 5.5], ['spoeghus', 44.5, 16], ['graeskar', 62, 6.5], ['spoegelse', 73, 8.5], ['kat', 89, 8], ['graeskar', 94, 7]] },
    jul: { navn: 'Jul', hat: 'nissehue', fald: 'sne', kaede: 'lys', kf: ['#ef7f78', '#f6cf6a', '#7cc796', '#8dbcf2'], vis: ['gran', 'nisse', 'snemand', 'julehjerte'],
      lys: { bg: '#e6efe6', g1: '#cde6d3', g2: '#f6d5d1', card: '#fffefc', fill: '#a5d4b1', on: '#1b4a2b', jord: '#ffffff' }, moerk: { bg: '#0f2117', g1: '#1d4a2e', g2: '#4a1d1d', card: '#1b3425', fill: '#f4d27c', on: '#3c2c03', jord: '#dfe9ee' },
      scene: [['gran', .5, 13], ['nisse', 7.5, 9], ['snemand', 21, 9.5], ['gran', 32, 10], ['hus', 43.5, 14], ['gave', 59, 4], ['nisse', 65, 8.5], ['gran', 74, 11], ['snemand', 88, 9.5], ['gran', 94, 13]] },
    foedselsdag: { navn: 'Fødselsdag', hat: 'festhat', fald: 'konfetti', kaede: 'dannebrog', kf: ['#d8354a', '#f6cf6a', '#86b9f6', '#90d083'], vis: ['lagkage', 'flagstang', 'gave', 'ballon'], tekst: 'Når der står fødselsdag i kalenderen',
      lys: { bg: '#fdeeee', g1: '#fad3d3', g2: '#fdebbd', card: '#fffefd', fill: '#f4d27c', on: '#4f3a05', jord: '#c5e3b6' }, moerk: { bg: '#281518', g1: '#5f2028', g2: '#4b3a19', card: '#3a2226', fill: '#f4d27c', on: '#3c2c03', jord: '#40583c' },
      scene: [['flagstang', .5, 14], ['gave', 7.5, 5], ['ballon', 20, 12], ['gave', 32, 4.5], ['lagkage', 45, 10], ['gave', 60, 5], ['ballon', 72, 12], ['gave', 88.5, 5], ['flagstang', 94, 14]] },
  };

  /* ---- datoer ---- */
  const D = (y, m, d) => new Date(y, m - 1, d), plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  function paaske(y) { // 1. påskedag (gregoriansk)
    const a = y % 19, b = y / 100 | 0, k = y % 100;
    const d = b >> 2, e2 = b % 4, f = (b + 8) / 25 | 0, g = (b - f + 1) / 3 | 0, hh = (19 * a + b - d - g + 15) % 30, i = k >> 2, kk = k % 4, L = (32 + 2 * e2 + 2 * i - hh - kk) % 7, m = (a + 11 * hh + 22 * L) / 451 | 0, n = hh + L - 7 * m + 114;
    return D(y, n / 31 | 0, n % 31 + 1);
  }
  // Første match vinder, så fastelavn går foran Valentinsdag i de år, de falder sammen
  const PERIODE = {
    fastelavn: (y) => [plus(paaske(y), -55), plus(paaske(y), -49)],
    valentin: (y) => [D(y, 2, 10), D(y, 2, 14)],
    paaske: (y) => [plus(paaske(y), -7), plus(paaske(y), 1)],
    sommer: (y) => [D(y, 6, 23), D(y, 8, 8)],
    halloween: (y) => [D(y, 10, 24), D(y, 10, 31)],
    jul: (y) => [D(y, 12, 1), D(y, 12, 26)],
    nytaar: (y) => [D(y, 12, 27), D(y + 1, 1, 2)],
  };
  const dag = (d) => plus(d, 0);
  function idag(nu = new Date(), foedselsdag = false) {
    if (foedselsdag) return 'foedselsdag';
    const t = dag(nu), y = t.getFullYear();
    for (const k in PERIODE) for (const yy of [y - 1, y]) { const [a, b] = PERIODE[k](yy); if (t >= a && t <= b) return k; }
    return 'standard';
  }
  function naeste(k, nu = new Date()) { // den periode, der er i gang eller kommer næste gang
    const t = dag(nu), y = t.getFullYear();
    return PERIODE[k] && [y - 1, y, y + 1].map(PERIODE[k]).find(([, b]) => b >= t);
  }
  const M = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  function periodeTekst(k, nu) {
    const r = naeste(k, nu); if (!r) return T[k].tekst || '';
    const [a, b] = r; return a.getMonth() === b.getMonth() ? `${a.getDate()}.–${b.getDate()}. ${M[b.getMonth()]}` : `${a.getDate()}. ${M[a.getMonth()]} – ${b.getDate()}. ${M[b.getMonth()]}`;
  }

  /* ---- pynt ---- */
  const KAEDE = {
    lys: (f) => p('M-4 2h8v5h-8z', '#5b6478') + e(0, 15, 6, 9, f, 'class="blink"'),
    vimpel: (f) => p('M-13 0H13L0 24Z', f), hjerte: (f) => heart(0, 14, .7, f),
    aeg: (f) => l('M0 0v5', '#a79c8a', 1.5) + e(0, 16, 8.5, 11, f) + l('M-8 16l4-3 4 3 4-3 4 3', '#fff', 2),
    dannebrog: () => flag(-15, 0, 1), graeskar: () => l('M0 0v6', '#5d9a63', 3) + e(-5, 16, 7, 10, '#e98232') + e(5, 16, 7, 10, '#e98232') + e(0, 16, 7, 11, '#f59a44') + p('M-6 14l3-4 2 4zM1 14l3-4 2 4zM-6 18q6 6 12 0q-6 2-12 0z', '#ffe9a8'),
  };
  function kaede(t, w) {
    if (!t.kaede) return '';
    const n = Math.max(6, Math.round(w / 105)), s = w / n; let ud = '', bue = 'M0 3';
    for (let i = 0; i < n; i++) { bue += `Q${(i + .5) * s} 26 ${(i + 1) * s} 3`; for (const u of t.kaede === 'dannebrog' ? [.3, .7] : [.25, .5, .75]) { const x = (i + u) * s, y = 3 * (1 - u) ** 2 + 52 * u * (1 - u) + 3 * u * u; ud += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(u - .5) * -24}) scale(.86)">${KAEDE[t.kaede](t.kf[Math.floor(i * 3 + u * 4 - 1) % t.kf.length])}</g>`; } }
    return `<svg width="${w}" height="44" viewBox="0 0 ${w} 44">${l(bue, 'var(--snor)', 1.8)}${ud}</svg>`;
  }
  const FALD = {
    sne: () => `<svg viewBox="-12 -12 24 24">${[0, 60, 120].map((a) => `<path d="M0-10V10M-3-8L0-5L3-8M-3 8L0 5L3 8" stroke="var(--sne)" stroke-width="1.7" fill="none" stroke-linecap="round" transform="rotate(${a})"/>`).join('')}</svg>`,
    hjerte: (f) => `<svg viewBox="-18 -14 36 36">${heart(0, 0, 1, f)}</svg>`, konfetti: (f, i) => `<svg viewBox="0 0 20 20">${i % 3 ? q(5, 3, 9, 14, f, 2) : c(10, 10, 6, f)}</svg>`,
    blad: () => `<svg viewBox="0 0 20 20">${p('M3 10Q8 1 17 5Q16 15 6 16Q3 14 3 10Z', '#f7b9cb')}</svg>`,
    flagermus: () => `<svg viewBox="0 0 44 22">${p('M22 7l3-5 2 5Q34 0 43 5Q38 9 38 15Q33 11 30 15Q26 13 22 20Q18 13 14 15Q11 11 6 15Q6 9 1 5Q10 0 17 7l2-5z', 'var(--flag)')}</svg>`,
  };
  // Få elementer og kun transform, så Raspberry Pi'en kan følge med
  const fald = (t, n) => !t.fald ? '' : Array.from({ length: n }, (_, i) => `<i style="left:${(i * 61.8 + 7) % 100}%;--s:${.8 + (i * 7 % 5) * .18};--t:${15 + i * 5 % 13}s;--d:${-(i * 4.7)}s;--v:${i % 2 ? 1 : -1}">${FALD[t.fald](t.kf[i % t.kf.length], i)}</i>`).join('');
  const scene = (t) => !t.scene ? '' : `<svg class="jord" viewBox="0 0 1000 100" preserveAspectRatio="none">${p('M0 16Q120 0 250 12T520 8T780 13T1000 6V100H0Z', 'var(--jord)')}</svg>` + t.scene.map(([f, x, h]) => svg(F[f], x > 12 && x < 86 ? 'fig midt' : 'fig', `left:${x}%;height:calc(${h}rem * var(--fs,1))`)).join('');
  return { T, F, H, svg, idag, naeste, periodeTekst, paaske, kaede, fald, scene };
})();
