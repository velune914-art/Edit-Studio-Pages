(() => {
  'use strict';

  const canvas = document.getElementById('screen');
  if (!canvas) return;
  const ctx = canvas.getContext('2d', { alpha: false });
  const audio = document.getElementById('audio');
  const seek = document.getElementById('seek');
  const statusEl = document.getElementById('status');
  const playBtn = document.getElementById('play');
  const exportBtn = document.getElementById('export');
  const colorInput = document.getElementById('color');
  const slotsRoot = document.getElementById('slots');
  const countEl = document.getElementById('asset-count');
  const timeEl = document.getElementById('timecode');
  const soundInput = document.getElementById('sound');

  const W = 810;
  const H = 1080;
  const FPS = 30;
  const REQUIRED_ASSETS = 4;
  const TOTAL_FRAMES = 418;
  const DURATION = TOTAL_FRAMES / FPS;
  const images = Array(12).fill(null);
  const objectUrls = Array(12).fill(null);
  let playing = false;
  let rafId = 0;
  let exporting = false;
  let exportRaf = 0;
  let audioGraph = null;

  const shots = [
    { start: 0.00, mode: 'intro', transition: 'flash' },
    { start: 0.63, mode: 'hero', asset: 0, angle: -0.13, transition: 'whip' },
    { start: 1.27, mode: 'lineup', asset: 1, transition: 'zoom' },
    { start: 1.90, mode: 'pour', asset: 2, transition: 'whip' },
    { start: 2.0667, mode: 'collage', transition: 'whip' },
    { start: 3.17, mode: 'lineup', asset: 2, transition: 'whip' },
    { start: 3.83, mode: 'macro', asset: 0, angle: -0.08, transition: 'whip' },
    { start: 4.47, mode: 'pour', asset: 1, transition: 'flash' },
    { start: 5.10, mode: 'splash', asset: 2, transition: 'zoom' },
    { start: 5.73, mode: 'lineup', asset: 0, transition: 'cross' },
    { start: 6.33, mode: 'ice', asset: 1, transition: 'cross' },
    { start: 7.00, mode: 'macro', asset: 0, angle: 0.10, transition: 'whip' },
    { start: 7.63, mode: 'pour', asset: 2, transition: 'flash' },
    { start: 8.27, mode: 'lineup', asset: 1, transition: 'zoom' },
    { start: 8.60, mode: 'ice', asset: 0, transition: 'red' },
    { start: 8.87, mode: 'macro', asset: 2, angle: -0.12, transition: 'whip' },
    { start: 9.53, mode: 'pour', asset: 0, transition: 'flash' },
    { start: 10.17, mode: 'ice', asset: 1, transition: 'zoom' },
    { start: 10.80, mode: 'hero', asset: 0, angle: 0.08, transition: 'glitch' },
    { start: 11.40, mode: 'halftone', asset: 2, transition: 'red' },
    { start: 12.03, mode: 'macro', asset: 0, angle: -0.09, transition: 'whip' },
    { start: 12.67, mode: 'pour', asset: 1, transition: 'flash' },
    { start: 13.30, mode: 'end', asset: 0, transition: 'fade' }
  ];

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const mix = (a, b, p) => a + (b - a) * p;
  const smooth = p => { p = clamp(p, 0, 1); return p * p * (3 - 2 * p); };
  const fract = x => x - Math.floor(x);
  const easeOut = p => 1 - Math.pow(1 - clamp(p, 0, 1), 3);
  const assets = () => images.filter(Boolean);
  const pick = i => {
    const list = assets();
    return list.length ? list[((i % list.length) + list.length) % list.length] : null;
  };

  function setStatus(message) {
    if (statusEl) statusEl.textContent = message || '';
  }

  function clock(t) {
    const s = clamp(t, 0, DURATION);
    const mm = Math.floor(s / 60);
    const ss = (s % 60).toFixed(2).padStart(5, '0');
    return String(mm).padStart(2, '0') + ':' + ss;
  }

  function updateReadout(t) {
    if (timeEl) timeEl.textContent = clock(t) + ' / ' + clock(DURATION);
  }

  function updateAssetCount() {
    const n = assets().length;
    if (countEl) countEl.textContent = n + ' / 12';
    if (playBtn) playBtn.disabled = n < REQUIRED_ASSETS || exporting;
    if (exportBtn) exportBtn.disabled = n < REQUIRED_ASSETS || exporting;
  }

  function drawSlot(index) {
    const host = document.getElementById('slot-' + index);
    if (!host) return;
    host.innerHTML = '';
    const label = document.createElement('label');
    label.className = 'asset-pick';
    const img = document.createElement('img');
    img.alt = images[index] ? 'Podgląd obrazu ' + (index + 1) : '';
    if (images[index]) {
      img.src = objectUrls[index];
      label.classList.add('has-image');
    } else {
      img.hidden = true;
      const plus = document.createElement('span');
      plus.className = 'slot-plus';
      plus.textContent = '+';
      label.appendChild(plus);
    }
    const caption = document.createElement('span');
    caption.className = 'slot-caption';
    const slotNames = ['Szklanka', 'Butelka', 'Nalewanie', 'Poziomy produkt'];
    caption.textContent = index < 4
      ? (images[index] ? slotNames[index] : 'Dodaj ' + slotNames[index])
      : (images[index] ? 'Obraz ' + (index + 1) : 'Dodaj PNG ' + (index + 1));
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/webp,image/jpeg';
    input.setAttribute('aria-label', 'Wybierz obraz ' + (index + 1));
    input.addEventListener('change', event => loadAsset(index, event.target.files && event.target.files[0]));
    label.append(img, caption, input);
    host.appendChild(label);

    if (images[index]) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove-asset';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Usuń obraz ' + (index + 1));
      remove.addEventListener('click', () => {
        images[index] = null;
        if (objectUrls[index]) URL.revokeObjectURL(objectUrls[index]);
        objectUrls[index] = null;
        drawSlot(index);
        updateAssetCount();
        drawAt(+seek.value / FPS);
      });
      host.appendChild(remove);
    }
  }

  function loadAsset(index, file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('Wybierz plik graficzny, najlepiej PNG z przezroczystym tłem.');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (objectUrls[index]) URL.revokeObjectURL(objectUrls[index]);
      images[index] = img;
      objectUrls[index] = url;
      drawSlot(index);
      updateAssetCount();
      drawAt(+seek.value / FPS);
      setStatus('Dodano obraz ' + (index + 1) + '.');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus('Nie udało się otworzyć tego obrazu. Spróbuj pliku PNG lub WebP.');
    };
    img.src = url;
  }

  function background(target, mode, t) {
    const base = colorInput ? colorInput.value : '#07090d';
    const dark = mode === 'ice' ? '#06131b' : '#080609';
    const grad = target.createLinearGradient(0, 0, W * 0.8, H);
    if (mode === 'ice') {
      grad.addColorStop(0, '#07151f');
      grad.addColorStop(0.52, '#102c39');
      grad.addColorStop(1, '#03070c');
    } else if (mode === 'halftone' || mode === 'end') {
      grad.addColorStop(0, '#20080d');
      grad.addColorStop(0.5, '#080508');
      grad.addColorStop(1, '#020204');
    } else {
      grad.addColorStop(0, base || dark);
      grad.addColorStop(0.55, '#100b10');
      grad.addColorStop(1, '#020204');
    }
    target.fillStyle = grad;
    target.fillRect(0, 0, W, H);

    const glow = target.createRadialGradient(W * 0.52, H * 0.47, 30, W * 0.52, H * 0.47, H * 0.75);
    glow.addColorStop(0, mode === 'ice' ? 'rgba(77,177,208,.20)' : 'rgba(172,29,39,.17)');
    glow.addColorStop(0.5, 'rgba(45,17,22,.08)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    target.fillStyle = glow;
    target.fillRect(0, 0, W, H);

    drawBokeh(target, t, mode === 'ice');
  }

  function drawBokeh(target, t, cold) {
    target.save();
    for (let i = 0; i < 38; i++) {
      const x = fract(i * 0.6180339887 + 0.17) * W;
      const y = fract(i * 0.754877666 + 0.07 + t * (0.008 + (i % 4) * 0.002)) * H;
      const r = 1.2 + (i % 5) * 1.55;
      const a = 0.05 + (i % 4) * 0.025;
      target.globalAlpha = a;
      target.fillStyle = cold ? (i % 3 ? '#d6f7ff' : '#4fb3d0') : (i % 4 ? '#f5a64f' : '#e6333b');
      target.beginPath();
      target.arc(x, y, r, 0, Math.PI * 2);
      target.fill();
    }
    target.restore();
  }

  function containSize(img, maxW, maxH) {
    const ratio = Math.min(maxW / img.width, maxH / img.height);
    return { w: img.width * ratio, h: img.height * ratio };
  }

  function drawProduct(target, img, x, y, maxW, maxH, scale, angle, glow, alpha) {
    if (!img) return;
    const size = containSize(img, maxW, maxH);
    target.save();
    target.translate(x, y);
    target.rotate(angle || 0);
    target.globalAlpha = alpha == null ? 1 : alpha;
    target.shadowColor = glow || 'rgba(230,34,48,.46)';
    target.shadowBlur = 34;
    target.drawImage(img, -size.w * scale / 2, -size.h * scale / 2, size.w * scale, size.h * scale);
    target.shadowBlur = 0;
    target.restore();
  }

  function drawMacro(target, img, x, y, scale, angle) {
    if (!img) return;
    const size = containSize(img, W * 0.90, H * 0.92);
    target.save();
    target.translate(x, y);
    target.rotate(angle || 0);
    target.shadowColor = 'rgba(224,26,43,.5)';
    target.shadowBlur = 44;
    target.drawImage(img, -size.w * scale / 2, -size.h * scale / 2, size.w * scale, size.h * scale);
    target.restore();
  }

  function drawGlass(target, x, y, width, height, fillLevel, cold) {
    target.save();
    target.translate(x, y);
    const top = -height / 2;
    const bottom = height / 2;
    target.beginPath();
    target.moveTo(-width * 0.46, top);
    target.lineTo(width * 0.46, top);
    target.lineTo(width * 0.32, bottom);
    target.quadraticCurveTo(0, bottom + 12, -width * 0.32, bottom);
    target.closePath();
    target.fillStyle = 'rgba(180,225,236,.055)';
    target.fill();
    target.strokeStyle = 'rgba(223,246,255,.62)';
    target.lineWidth = 3;
    target.stroke();
    target.beginPath();
    target.moveTo(-width * 0.39, top + 8);
    target.lineTo(width * 0.39, top + 8);
    target.strokeStyle = 'rgba(255,255,255,.52)';
    target.lineWidth = 5;
    target.stroke();
    const levelY = mix(bottom - 8, top + 35, clamp(fillLevel, 0.15, 0.85));
    target.save();
    target.beginPath();
    target.moveTo(-width * 0.38, levelY);
    target.lineTo(width * 0.38, levelY);
    target.lineTo(width * 0.31, bottom - 8);
    target.quadraticCurveTo(0, bottom, -width * 0.31, bottom - 8);
    target.closePath();
    const liquid = target.createLinearGradient(0, levelY, 0, bottom);
    liquid.addColorStop(0, cold ? 'rgba(200,245,255,.43)' : 'rgba(238,164,50,.87)');
    liquid.addColorStop(0.28, cold ? 'rgba(38,111,147,.68)' : 'rgba(142,57,17,.92)');
    liquid.addColorStop(1, 'rgba(36,12,8,.95)');
    target.fillStyle = liquid;
    target.fill();
    target.restore();
    target.globalAlpha = 0.58;
    target.fillStyle = '#fff';
    target.fillRect(-width * 0.32, top + 22, 4, height * 0.45);
    target.restore();
  }

  function drawPour(target, t, p, x, y, scale) {
    target.save();
    const flow = 0.5 + 0.5 * Math.sin(t * 11);
    const startX = x + 36 * Math.sin(t * 2.7);
    const startY = y - H * 0.32;
    const endX = x + 16 * Math.sin(t * 3.1);
    const endY = y + H * 0.15;
    target.lineCap = 'round';
    target.beginPath();
    target.moveTo(startX, startY);
    target.bezierCurveTo(startX + 30, startY + H * 0.18, endX - 36, endY - H * 0.12, endX, endY);
    const liquid = target.createLinearGradient(startX, startY, endX, endY);
    liquid.addColorStop(0, 'rgba(255,194,81,.25)');
    liquid.addColorStop(0.38, 'rgba(213,107,27,.95)');
    liquid.addColorStop(0.75, 'rgba(110,44,13,.95)');
    liquid.addColorStop(1, 'rgba(255,193,78,.75)');
    target.strokeStyle = liquid;
    target.lineWidth = 10 + flow * 5;
    target.shadowColor = 'rgba(246,133,33,.75)';
    target.shadowBlur = 18;
    target.stroke();
    target.shadowBlur = 0;
    target.beginPath();
    target.moveTo(startX - 2, startY);
    target.bezierCurveTo(startX + 20, startY + H * 0.17, endX - 24, endY - H * 0.13, endX - 2, endY);
    target.strokeStyle = 'rgba(255,222,145,.65)';
    target.lineWidth = 2.5;
    target.stroke();
    target.restore();
  }

  function drawSplash(target, x, y, t, cold, strength) {
    target.save();
    const n = 52;
    for (let i = 0; i < n; i++) {
      const seed = i * 12.9898;
      const angle = (i / n) * Math.PI * 2 + Math.sin(t * 1.3 + i) * 0.08;
      const wave = 0.55 + 0.45 * Math.sin(t * 5 + i * 0.73);
      const radius = (70 + (i % 8) * 19) * (0.72 + strength * 0.32) * wave;
      const px = x + Math.cos(angle) * radius * 1.1;
      const py = y + Math.sin(angle) * radius * 0.60 + Math.sin(t * 2 + seed) * 8;
      const r = 1.5 + (i % 5) * 1.25;
      target.globalAlpha = 0.20 + (i % 4) * 0.11;
      target.fillStyle = cold ? '#c8f5ff' : (i % 3 ? '#f6bc63' : '#f8ead1');
      target.beginPath();
      target.arc(px, py, r, 0, Math.PI * 2);
      target.fill();
    }
    target.globalAlpha = 0.34;
    target.strokeStyle = cold ? '#a9efff' : '#f5b75b';
    target.lineWidth = 3;
    for (let j = 0; j < 5; j++) {
      const rx = 90 + j * 27 + Math.sin(t * 2 + j) * 10;
      const ry = 30 + j * 11;
      target.beginPath();
      target.ellipse(x, y, rx, ry, (j % 2 ? -1 : 1) * 0.15, Math.PI * 1.05, Math.PI * 1.95);
      target.stroke();
    }
    target.restore();
  }

  function drawGlassAndPour(target, t, p, cold) {
    drawGlass(target, W * 0.52, H * 0.70, 235, 400, 0.64 + 0.08 * Math.sin(t * 2), cold);
    drawPour(target, t, p, W * 0.52, H * 0.43, 1);
    drawSplash(target, W * 0.52, H * 0.73, t, cold, 0.9);
  }

  function drawPanels(target, t, assetOffset) {
    const gutter = 13;
    target.save();
    target.fillStyle = '#020204';
    target.fillRect(0, 0, W, H);
    const items = [pick(assetOffset), pick(assetOffset + 1), pick(assetOffset + 2)].filter(Boolean);
    const widths = [W * 0.34, W * 0.32, W * 0.34];
    let x = 0;
    items.forEach((img, i) => {
      const w = widths[i] || W / 3;
      target.save();
      target.beginPath();
      target.rect(x + gutter / 2, 0, w - gutter, H);
      target.clip();
      backgroundPanel(target, i, t);
      drawProduct(target, img, x + w / 2, H * (0.49 + 0.025 * Math.sin(t * 2 + i)), w * 0.94, H * 0.74, 1.08, (i - 1) * 0.10, 'rgba(231,38,47,.5)');
      target.restore();
      x += w;
    });
    target.restore();
  }

  function backgroundPanel(target, index, t) {
    const g = target.createLinearGradient(0, 0, W * 0.4, H);
    g.addColorStop(0, index === 1 ? '#17262c' : '#1b0d12');
    g.addColorStop(1, '#030305');
    target.fillStyle = g;
    target.fillRect(0, 0, W, H);
    target.globalAlpha = 0.25;
    target.fillStyle = index === 1 ? '#7ec3d7' : '#db333a';
    target.beginPath();
    target.arc(W * (0.18 + index * 0.32), H * 0.34, 160 + index * 20, 0, Math.PI * 2);
    target.fill();
    target.globalAlpha = 1;
  }

  function drawHalftone(target, t, img) {
    const g = target.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, '#8e111d');
    g.addColorStop(0.42, '#31090f');
    g.addColorStop(1, '#040406');
    target.fillStyle = g;
    target.fillRect(0, 0, W, H);
    target.save();
    target.globalAlpha = 0.23;
    target.fillStyle = '#f2d5cb';
    for (let y = 0; y < H; y += 17) {
      for (let x = 0; x < W; x += 17) {
        const r = 1.2 + 1.4 * (0.5 + 0.5 * Math.sin(x * 0.025 + y * 0.02 + t * 5));
        target.beginPath();
        target.arc(x, y, r, 0, Math.PI * 2);
        target.fill();
      }
    }
    target.restore();
    if (img) drawProduct(target, img, W * 0.52, H * 0.53, W * 0.78, H * 0.80, 1.05, -0.11, 'rgba(255,44,44,.5)');
  }

  function drawCollageImage(target, img, centerX, centerY, maxW, maxH) {
    if (!img) return;
    const size = containSize(img, maxW, maxH);
    target.save();
    target.drawImage(img, centerX - size.w / 2, centerY - size.h / 2, size.w, size.h);
    target.restore();
  }

  // First reconstructed section: four supplied image layers, sampled at 30 fps.
  // Frame 62 (2.0667s) through frame 75 (2.5000s). Coordinates are normalized
  // to the preview canvas, so the same motion is used in preview and export.
  function drawCollage(target, t) {
    target.fillStyle = '#050609';
    target.fillRect(0, 0, W, H);

    const motion = [
      // [glassX, glassW, bottleX, bottleW, pourX, pourW, lowerX, lowerW]
      [0.055,0.180, 0.340,0.420, 0.800,0.420, 0.070,0.180],
      [0.065,0.200, 0.360,0.410, 0.810,0.410, 0.090,0.210],
      [0.080,0.230, 0.380,0.400, 0.820,0.400, 0.110,0.240],
      [0.090,0.250, 0.380,0.400, 0.830,0.400, 0.130,0.260],
      [0.105,0.270, 0.390,0.390, 0.835,0.390, 0.150,0.290],
      [0.120,0.290, 0.410,0.380, 0.840,0.380, 0.170,0.320],
      [0.130,0.300, 0.420,0.370, 0.845,0.370, 0.180,0.340],
      [0.140,0.310, 0.430,0.360, 0.850,0.360, 0.190,0.360],
      [0.150,0.330, 0.440,0.350, 0.855,0.350, 0.200,0.380],
      [0.160,0.340, 0.450,0.340, 0.860,0.340, 0.210,0.400],
      [0.170,0.350, 0.460,0.330, 0.865,0.340, 0.210,0.410],
      [0.180,0.360, 0.470,0.320, 0.870,0.340, 0.210,0.420],
      [0.190,0.370, 0.480,0.310, 0.875,0.330, 0.210,0.420],
      [0.190,0.370, 0.480,0.310, 0.875,0.330, 0.210,0.420]
    ];

    const frame = clamp(Math.round((t - 2.0667) * FPS), 0, motion.length - 1);
    const m = motion[frame];

    // Keep slot identities fixed. Empty slots are not silently replaced by
    // whichever later image happens to be uploaded.
    const glass = images[0];
    const bottle = images[1];
    const pouringCan = images[2];
    const lowerProduct = images[3];

    // Back-to-front order matches the overlaps in the reference.
    drawCollageImage(target, bottle, W * m[2], H * 0.555, W * m[3], H * 0.735);
    drawCollageImage(target, pouringCan, W * m[4], H * 0.515, W * m[5], H * 0.755);
    drawCollageImage(target, glass, W * m[0], H * 0.565, W * m[1], H * 0.625);
    drawCollageImage(target, lowerProduct, W * m[6], H * 0.865, W * m[7], H * 0.205);
  }

  function renderShot(target, shot, t, p, index) {
    const img = pick(shot.asset == null ? index : shot.asset);
    if (shot.mode === 'collage') {
      target.fillStyle = '#050609';
      target.fillRect(0, 0, W, H);
    } else {
      background(target, shot.mode, t);
    }
    const pulse = 1 + 0.025 * Math.sin(p * Math.PI * 2);
    const drift = Math.sin(p * Math.PI) * 17;
    switch (shot.mode) {
      case 'collage':
        drawCollage(target, t);
        break;
      case 'intro': {
        const light = target.createRadialGradient(W * 0.5, H * 0.52, 4, W * 0.5, H * 0.52, 400);
        light.addColorStop(0, 'rgba(235,31,45,.28)');
        light.addColorStop(1, 'rgba(0,0,0,0)');
        target.fillStyle = light;
        target.fillRect(0, 0, W, H);
        if (img) drawProduct(target, img, W * 0.5, H * 0.52, W * 0.65, H * 0.68, 0.82 + p * 0.20, -0.10, 'rgba(236,28,44,.5)', smooth(p));
        break;
      }
      case 'hero': {
        drawProduct(target, img, W * 0.51 + drift, H * 0.49, W * 0.79, H * 0.84, pulse * (0.98 + p * 0.10), shot.angle || 0, 'rgba(224,35,48,.58)');
        drawSplash(target, W * 0.5, H * 0.72, t, false, 0.36);
        break;
      }
      case 'lineup': {
        const a = pick(shot.asset == null ? 0 : shot.asset);
        const b = pick((shot.asset == null ? 1 : shot.asset) + 1);
        const c = pick((shot.asset == null ? 2 : shot.asset) + 2);
        if (a && b && c && assets().length > 2) {
          drawProduct(target, a, W * 0.23, H * 0.54, W * 0.42, H * 0.64, 0.95, -0.13, 'rgba(236,33,45,.4)');
          drawProduct(target, b, W * 0.52, H * 0.49, W * 0.46, H * 0.77, 1.08, 0.02, 'rgba(240,45,43,.48)');
          drawProduct(target, c, W * 0.80, H * 0.55, W * 0.39, H * 0.60, 0.90, 0.13, 'rgba(236,33,45,.4)');
        } else {
          drawProduct(target, a, W * 0.38, H * 0.51, W * 0.61, H * 0.80, 0.97, -0.11, 'rgba(236,33,45,.46)');
          drawProduct(target, b, W * 0.70, H * 0.60, W * 0.49, H * 0.63, 0.82, 0.12, 'rgba(236,33,45,.4)');
        }
        drawSplash(target, W * 0.5, H * 0.76, t, false, 0.58);
        break;
      }
      case 'pour': {
        drawProduct(target, img, W * 0.68, H * 0.28 + drift, W * 0.55, H * 0.55, 0.94 + p * 0.07, 0.43 + (shot.angle || 0), 'rgba(238,37,42,.5)');
        drawGlassAndPour(target, t, p, false);
        break;
      }
      case 'macro': {
        drawMacro(target, img, W * (0.52 + 0.025 * Math.sin(t * 2)), H * 0.49, 1.16 + 0.12 * easeOut(p), shot.angle || 0);
        drawSplash(target, W * 0.52, H * 0.76, t, false, 0.52);
        break;
      }
      case 'splash': {
        drawGlass(target, W * 0.50, H * 0.65, 275, 430, 0.62, false);
        drawProduct(target, img, W * 0.54, H * 0.39, W * 0.62, H * 0.56, 1.0, -0.25, 'rgba(236,36,39,.55)');
        drawPour(target, t, p, W * 0.50, H * 0.47, 1);
        drawSplash(target, W * 0.50, H * 0.70, t, false, 1.0);
        break;
      }
      case 'ice': {
        drawSplash(target, W * 0.5, H * 0.69, t, true, 1.1);
        drawProduct(target, img, W * 0.50 + drift, H * 0.47, W * 0.76, H * 0.80, 1.07 + p * 0.06, shot.angle || -0.08, 'rgba(79,193,220,.44)');
        for (let i = 0; i < 22; i++) {
          const x = fract(i * 0.342 + t * 0.012) * W;
          const y = fract(i * 0.721 - t * 0.021) * H;
          target.globalAlpha = 0.12 + (i % 4) * 0.06;
          target.strokeStyle = '#d7f8ff';
          target.lineWidth = 2;
          target.beginPath();
          target.arc(x, y, 4 + (i % 4) * 3, 0, Math.PI * 2);
          target.stroke();
        }
        target.globalAlpha = 1;
        break;
      }
      case 'halftone':
        drawHalftone(target, t, img);
        break;
      case 'end': {
        drawPanels(target, t, shot.asset || 0);
        target.fillStyle = 'rgba(0,0,0,' + smooth(p) + ')';
        target.fillRect(0, 0, W, H);
        break;
      }
      default:
        drawProduct(target, img, W * 0.5, H * 0.5, W * 0.8, H * 0.8, 1, 0, 'rgba(225,35,45,.45)');
    }
    if (shot.mode !== 'collage') drawVignette(target);
    if (shot.mode !== 'intro' && shot.mode !== 'end' && shot.mode !== 'collage') drawGrain(target, t, 0.18);
  }

  function drawVignette(target) {
    const g = target.createRadialGradient(W * 0.5, H * 0.46, H * 0.17, W * 0.5, H * 0.49, H * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.72, 'rgba(0,0,0,.10)');
    g.addColorStop(1, 'rgba(0,0,0,.73)');
    target.fillStyle = g;
    target.fillRect(0, 0, W, H);
  }

  function drawGrain(target, t, opacity) {
    target.save();
    target.globalAlpha = opacity;
    for (let i = 0; i < 115; i++) {
      const x = fract(i * 0.754877666 + t * (i % 2 ? 0.13 : -0.09)) * W;
      const y = fract(i * 0.569840291 + t * (i % 3 ? -0.11 : 0.07)) * H;
      target.fillStyle = i % 2 ? '#f4e7d8' : '#0a0808';
      target.fillRect(x, y, 1 + (i % 2), 1 + (i % 2));
    }
    target.restore();
  }

  const bufferA = document.createElement('canvas');
  const bufferB = document.createElement('canvas');
  bufferA.width = bufferB.width = W;
  bufferA.height = bufferB.height = H;
  const ctxA = bufferA.getContext('2d');
  const ctxB = bufferB.getContext('2d');

  function drawTransition(target, prevCanvas, nextCanvas, type, p) {
    p = smooth(p);
    target.save();
    if (type === 'whip') {
      const dir = 1;
      const blur = Math.round(14 * Math.sin(p * Math.PI));
      target.save();
      target.filter = blur ? 'blur(' + blur + 'px)' : 'none';
      target.globalAlpha = 1 - p;
      target.drawImage(prevCanvas, -dir * p * W * 0.38, 0, W, H);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, dir * (1 - p) * W * 0.38, 0, W, H);
      target.restore();
      target.globalAlpha = 0.34 * Math.sin(p * Math.PI);
      const streak = target.createLinearGradient(0, 0, W, 0);
      streak.addColorStop(0, 'rgba(255,35,45,0)');
      streak.addColorStop(0.48, 'rgba(245,231,211,.7)');
      streak.addColorStop(1, 'rgba(255,35,45,0)');
      target.fillStyle = streak;
      target.fillRect(0, H * (0.32 + p * 0.13), W, H * 0.09);
    } else if (type === 'cross') {
      target.globalAlpha = 1;
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, 0, 0);
      target.globalAlpha = 0.95 * Math.sin(p * Math.PI);
      target.strokeStyle = '#fff7e9';
      target.lineWidth = W * 0.25;
      target.lineCap = 'square';
      target.beginPath();
      target.moveTo(-W * 0.12, -H * 0.06);
      target.lineTo(W * 1.12, H * 1.06);
      target.moveTo(W * 1.12, -H * 0.06);
      target.lineTo(-W * 0.12, H * 1.06);
      target.stroke();
      target.globalAlpha = 0.18 * Math.sin(p * Math.PI);
      target.fillStyle = '#fff8e9';
      target.fillRect(0, 0, W, H);
    } else if (type === 'red') {
      target.globalAlpha = 1 - p;
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, 0, 0);
      const band = target.createLinearGradient(0, 0, W, 0);
      band.addColorStop(0, 'rgba(125,0,12,0)');
      band.addColorStop(0.42, 'rgba(241,31,48,.73)');
      band.addColorStop(0.58, 'rgba(255,225,203,.42)');
      band.addColorStop(1, 'rgba(125,0,12,0)');
      target.globalAlpha = Math.sin(p * Math.PI) * 0.74;
      target.fillStyle = band;
      target.fillRect(mix(-W, W, p), 0, W * 0.76, H);
    } else if (type === 'glitch') {
      target.drawImage(prevCanvas, 0, 0);
      const bands = 8;
      for (let i = 0; i < bands; i++) {
        const y = i * H / bands;
        const h = H / bands + 1;
        const offset = (i % 2 ? 1 : -1) * (1 - p) * 34;
        target.globalAlpha = p;
        target.drawImage(nextCanvas, 0, y, W, h, offset, y, W, h);
      }
      target.globalAlpha = 0.28 * Math.sin(p * Math.PI);
      target.fillStyle = '#ec1d36';
      target.fillRect((p - 0.5) * W, 0, 5, H);
    } else if (type === 'zoom') {
      target.globalAlpha = 1 - p;
      target.translate(W / 2, H / 2);
      target.scale(1 + p * 0.08, 1 + p * 0.08);
      target.drawImage(prevCanvas, -W / 2, -H / 2, W, H);
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.globalAlpha = p;
      target.translate(W / 2, H / 2);
      target.scale(1.09 - p * 0.09, 1.09 - p * 0.09);
      target.drawImage(nextCanvas, -W / 2, -H / 2, W, H);
    } else if (type === 'fade') {
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.fillStyle = '#000';
      target.fillRect(0, 0, W, H);
    } else {
      target.globalAlpha = 1 - p;
      target.drawImage(prevCanvas, 0, 0);
      target.globalAlpha = p;
      target.drawImage(nextCanvas, 0, 0);
      const flash = Math.max(0, 1 - Math.abs(p - 0.5) * 2);
      target.globalAlpha = flash * 0.26;
      target.fillStyle = '#fff1df';
      target.fillRect(0, 0, W, H);
    }
    target.restore();
  }

  function sceneIndexAt(t) {
    let index = 0;
    for (let i = 1; i < shots.length; i++) {
      if (t >= shots[i].start) index = i;
      else break;
    }
    return index;
  }

  function drawAt(t) {
    const time = clamp(t, 0, DURATION);
    const index = sceneIndexAt(time);
    const shot = shots[index];
    const end = index < shots.length - 1 ? shots[index + 1].start : DURATION;
    const progress = clamp((time - shot.start) / Math.max(0.001, end - shot.start), 0, 1);

    if (index > 0 && time < shot.start + 0.105 && shot.mode !== 'collage') {
      const prev = shots[index - 1];
      renderShot(ctxA, prev, time, 1, index - 1);
      renderShot(ctxB, shot, time, 0, index);
      const p = (time - (shot.start - 0.095)) / 0.20;
      drawTransition(ctx, bufferA, bufferB, shot.transition || 'flash', p);
    } else if (
      index < shots.length - 1 &&
      time > end - (shots[index + 1].mode === 'collage' ? 0.14 : 0.095)
    ) {
      const next = shots[index + 1];
      renderShot(ctxA, shot, time, 1, index);
      renderShot(ctxB, next, time, 0, index + 1);
      const transitionStart = next.mode === 'collage' ? 0.14 : 0.095;
      const transitionLength = next.mode === 'collage' ? 0.14 : 0.20;
      const p = (time - (end - transitionStart)) / transitionLength;
      drawTransition(ctx, bufferA, bufferB, next.transition || 'flash', p);
    } else {
      renderShot(ctx, shot, time, progress, index);
    }
    if (time < 0.55) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,' + (1 - smooth(time / 0.55)) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    if (time > 13.54) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,' + smooth((time - 13.54) / 0.39) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  function updateTime(t) {
    if (seek) seek.value = String(Math.round(clamp(t, 0, DURATION) * FPS));
    updateReadout(t);
  }

  function drawEmptyState() {
    ctx.fillStyle = '#050609';
    ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, H * 0.7);
    g.addColorStop(0, 'rgba(170,20,38,.22)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f5e9e9';
    ctx.font = '700 35px system-ui';
    ctx.fillText('COLA CUT', W / 2, H * 0.46);
    ctx.fillStyle = '#b7a9ad';
    ctx.font = '22px system-ui';
    ctx.fillText('Dodaj 4 obrazy PNG w kolejności z opisu', W / 2, H * 0.52);
    ctx.font = '16px system-ui';
    ctx.fillText('Najlepiej puszka, butelka i szkło', W / 2, H * 0.56);
  }

  function drawCurrent() {
    if (assets().length < REQUIRED_ASSETS) drawEmptyState();
    else drawAt(+seek.value / FPS);
    updateReadout(+seek.value / FPS);
  }

  function stopPlayback() {
    playing = false;
    cancelAnimationFrame(rafId);
    audio.pause();
    playBtn.textContent = '▶ Odtwórz';
  }

  function playbackTick() {
    if (!playing) return;
    const t = Math.min(DURATION, audio.currentTime || 0);
    updateTime(t);
    drawAt(t);
    if (audio.ended || t >= DURATION - 0.005) {
      stopPlayback();
      audio.currentTime = 0;
      updateTime(0);
      drawAt(0);
      return;
    }
    rafId = requestAnimationFrame(playbackTick);
  }

  if (window.STUDIO_AUDIO && audio) audio.src = window.STUDIO_AUDIO;

  if (soundInput) {
    soundInput.addEventListener('change', event => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      stopPlayback();
      if (audio.dataset.customUrl) URL.revokeObjectURL(audio.dataset.customUrl);
      const url = URL.createObjectURL(file);
      audio.dataset.customUrl = url;
      audio.src = url;
      audio.load();
      setStatus('Wczytano nowy dźwięk. Montaż zachowuje długość 13,93 s.');
    });
  }

  if (seek) {
    seek.min = '0';
    seek.max = String(TOTAL_FRAMES - 1);
    seek.value = '0';
    seek.addEventListener('input', () => {
      if (playing) stopPlayback();
      const t = +seek.value / FPS;
      if (audio && Number.isFinite(audio.duration)) audio.currentTime = Math.min(t, Math.max(0, audio.duration - 0.02));
      drawCurrent();
    });
  }

  if (playBtn) {
    playBtn.addEventListener('click', async () => {
      if (assets().length < REQUIRED_ASSETS) {
        setStatus('Dodaj 4 obrazy w kolejności: szklanka, butelka, nalewająca puszka, poziomy produkt.');
        return;
      }
      if (playing) {
        stopPlayback();
        return;
      }
      if (audio.readyState < 2) {
        setStatus('Dźwięk jest jeszcze wczytywany. Spróbuj ponownie za chwilę.');
        return;
      }
      if (+seek.value >= TOTAL_FRAMES - 2 || audio.currentTime >= DURATION - 0.05) {
        audio.currentTime = 0;
        seek.value = '0';
      } else {
        audio.currentTime = Math.min(+seek.value / FPS, Math.max(0, audio.duration - 0.02));
      }
      try {
        await audio.play();
        playing = true;
        playBtn.textContent = 'Ⅱ Pauza';
        playbackTick();
      } catch (error) {
        setStatus('Nie można odtworzyć dźwięku: ' + error.message);
      }
    });
  }

  async function getAudioGraph() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Ta przeglądarka nie obsługuje eksportu dźwięku.');
    if (!audioGraph) {
      const context = new AudioCtx();
      const source = context.createMediaElementSource(audio);
      source.connect(context.destination);
      audioGraph = { context, source };
    }
    if (audioGraph.context.state === 'suspended') await audioGraph.context.resume();
    return audioGraph;
  }

  function supportedMime() {
    if (!window.MediaRecorder) return '';
    const choices = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm'
    ];
    return choices.find(type => MediaRecorder.isTypeSupported(type)) || '';
  }

  function setExporting(value) {
    exporting = value;
    exportBtn.disabled = value || assets().length < REQUIRED_ASSETS;
    playBtn.disabled = value || assets().length < REQUIRED_ASSETS;
    if (value) playBtn.textContent = 'Renderowanie…';
    else playBtn.textContent = '▶ Odtwórz';
  }

  async function exportVideo() {
    if (assets().length < REQUIRED_ASSETS) {
      setStatus('Dodaj 4 obrazy w kolejności: szklanka, butelka, nalewająca puszka, poziomy produkt.');
      return;
    }
    if (!canvas.captureStream || !window.MediaRecorder) {
      setStatus('Eksport wymaga aktualnego Chrome na Androidzie lub komputerze.');
      return;
    }
    const mime = supportedMime();
    if (!mime) {
      setStatus('Ta przeglądarka nie udostępnia obsługiwanego formatu eksportu.');
      return;
    }

    stopPlayback();
    setExporting(true);
    let stream = null;
    let recorder = null;
    let destination = null;

    try {
      const graph = await getAudioGraph();
      destination = graph.context.createMediaStreamDestination();
      graph.source.connect(destination);
      stream = canvas.captureStream(FPS);
      destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));

      const options = { mimeType: mime, videoBitsPerSecond: 10000000 };
      recorder = new MediaRecorder(stream, options);
      const chunks = [];
      recorder.addEventListener('dataavailable', event => {
        if (event.data && event.data.size) chunks.push(event.data);
      });

      const completed = new Promise((resolve, reject) => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.addEventListener('error', event => reject(event.error || new Error('Błąd rejestratora.')), { once: true });
      });

      recorder.start(250);
      audio.currentTime = 0;
      updateTime(0);
      drawAt(0);
      await audio.play();

      let lastStatus = 0;
      const render = () => {
        const t = Math.min(DURATION, audio.currentTime || 0);
        drawAt(t);
        updateTime(t);
        const percent = Math.min(100, Math.round(t / DURATION * 100));
        if (percent !== lastStatus) {
          setStatus('Eksport filmu: ' + percent + '%');
          lastStatus = percent;
        }
        if (audio.ended || t >= DURATION - 0.005) {
          audio.pause();
          if (recorder.state === 'recording') recorder.stop();
          return;
        }
        exportRaf = requestAnimationFrame(render);
      };
      exportRaf = requestAnimationFrame(render);
      await completed;

      const blob = new Blob(chunks, { type: mime });
      if (!blob.size) throw new Error('Plik eksportu jest pusty.');
      const extension = mime.includes('mp4') ? 'mp4' : 'webm';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'cola-cut-edit.' + extension;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setStatus('Gotowe. Zapisano film ' + extension.toUpperCase() + '.');
    } catch (error) {
      if (recorder && recorder.state === 'recording') recorder.stop();
      setStatus('Eksport nieudany: ' + (error && error.message ? error.message : 'nieznany błąd'));
    } finally {
      cancelAnimationFrame(exportRaf);
      audio.pause();
      if (destination && audioGraph) {
        try { audioGraph.source.disconnect(destination); } catch (_) {}
      }
      if (stream) stream.getTracks().forEach(track => track.stop());
      setExporting(false);
      updateTime(0);
      drawCurrent();
    }
  }

  if (exportBtn) exportBtn.addEventListener('click', exportVideo);
  if (colorInput) colorInput.addEventListener('input', drawCurrent);

  for (let i = 0; i < 12; i++) {
    const slot = document.createElement('div');
    slot.className = 'asset-slot-wrap';
    slot.id = 'slot-' + i;
    slotsRoot.appendChild(slot);
    drawSlot(i);
  }

  updateAssetCount();
  if (audio) {
    audio.addEventListener('error', () => setStatus('Nie udało się wczytać dźwięku. Wybierz własny plik audio.'));
  }
  drawCurrent();
})();