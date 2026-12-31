/* ==========================================================================
   FormSnap — 100% Client-Side Exam Photo, Signature, PDF & Format Toolkit
   ========================================================================== */
(function () {
  'use strict';

  const toast = (msg) => window.FormSnapUI?.showToast(msg);

  // Formatting helpers
  function fmtKB(bytes) {
    if (!bytes && bytes !== 0) return '—';
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb >= 1024) return `${(kb / 1024).toFixed(2)} MB`;
    return `${kb.toFixed(1)} KB`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function baseName(filename) {
    return (filename || 'formsnap-file').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-');
  }

  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Could not decode this image file.'));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to export image blob.'));
        },
        mime,
        quality
      );
    });
  }

  // Safely pad a valid JPEG with a standard COM (0xFF 0xFE) comment marker
  // ONLY when a portal strictly enforces a minimum KB (e.g. 20KB photo / 10KB signature)
  // and even quality 0.98 stays under the threshold (such as pure white backgrounds).
  async function padJpegToMinBytes(blob, minBytes) {
    if (blob.size >= minBytes) return blob;
    const buf = new Uint8Array(await blob.arrayBuffer());
    // Must start with JPEG SOI (0xFF 0xD8)
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return blob;

    let remaining = minBytes - buf.length;
    const chunks = [];
    // Insert valid COM segments right after SOI (max payload ~65533 bytes per segment)
    while (remaining > 0) {
      const payloadLen = Math.min(Math.max(remaining - 4, 16), 65000);
      const seg = new Uint8Array(4 + payloadLen);
      seg[0] = 0xff;
      seg[1] = 0xfe;
      const lenField = payloadLen + 2;
      seg[2] = (lenField >> 8) & 0xff;
      seg[3] = lenField & 0xff;
      // Fill with ASCII spaces (valid harmless comment bytes)
      seg.fill(0x20, 4);
      chunks.push(seg);
      remaining -= seg.length;
    }

    const totalLen = buf.length + chunks.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(totalLen);
    out.set(buf.subarray(0, 2), 0);
    let offset = 2;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    out.set(buf.subarray(2), offset);
    return new Blob([out], { type: 'image/jpeg' });
  }

  // Binary search JPEG quality (+ optional adaptive downscaling) to hit [minKB, maxKB]
  async function compressCanvasToTargetKB(sourceCanvas, opts) {
    const {
      targetW,
      targetH,
      minKB = 0,
      maxKB = 50,
      targetKB = 42,
      padToMin = false,
      fillColor = '#FFFFFF'
    } = opts;

    const maxBytes = maxKB * 1024;
    const minBytes = minKB * 1024;
    const aimBytes = Math.min(maxBytes, Math.max(minBytes, targetKB * 1024));

    let scale = 1.0;
    let bestBlob = null;
    let finalW = targetW;
    let finalH = targetH;

    const work = document.createElement('canvas');
    const ctx = work.getContext('2d');

    function drawScaled(s) {
      finalW = Math.max(80, Math.round(targetW * s));
      finalH = Math.max(60, Math.round(targetH * s));
      work.width = finalW;
      work.height = finalH;
      ctx.fillStyle = fillColor;
      ctx.fillRect(0, 0, finalW, finalH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(sourceCanvas, 0, 0, finalW, finalH);
    }

    // Try up to 4 scale levels if image is still above maxBytes at low quality
    for (let attempt = 0; attempt < 4; attempt++) {
      drawScaled(scale);
      let lo = 0.14;
      let hi = 0.96;
      let candidate = null;

      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        const b = await canvasToBlob(work, 'image/jpeg', mid);
        if (b.size <= maxBytes) {
          candidate = b;
          if (b.size >= aimBytes * 0.92) {
            lo = mid;
          } else {
            lo = mid;
          }
        } else {
          hi = mid;
        }
      }

      if (candidate) {
        bestBlob = candidate;
        break;
      }
      scale *= 0.8;
    }

    if (!bestBlob) {
      drawScaled(0.45);
      bestBlob = await canvasToBlob(work, 'image/jpeg', 0.25);
    }

    // If portal requires a strict minimum size (e.g. 20KB or 10KB) and image is smaller:
    let wasPadded = false;
    if (padToMin && bestBlob.size < minBytes) {
      // First try max quality at original target dimensions for highest sharpness
      drawScaled(1.0);
      const maxQBlob = await canvasToBlob(work, 'image/jpeg', 0.98);
      if (maxQBlob.size <= maxBytes && maxQBlob.size > bestBlob.size) {
        bestBlob = maxQBlob;
      }
      if (bestBlob.size < minBytes) {
        bestBlob = await padJpegToMinBytes(bestBlob, Math.min(maxBytes, minBytes + 1200));
        wasPadded = true;
      }
    }

    return { blob: bestBlob, width: finalW, height: finalH, wasPadded };
  }

  // Generate clean local sample portrait or signature for instant demo
  function generateSampleCanvas(kind) {
    const c = document.createElement('canvas');
    if (kind === 'signature') {
      c.width = 700;
      c.height = 300;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = '#0F1B3D';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(95, 200);
      ctx.bezierCurveTo(135, 90, 210, 82, 195, 190);
      ctx.bezierCurveTo(185, 225, 255, 145, 285, 155);
      ctx.bezierCurveTo(315, 165, 290, 210, 340, 178);
      ctx.bezierCurveTo(375, 155, 415, 118, 430, 172);
      ctx.bezierCurveTo(445, 220, 495, 145, 530, 162);
      ctx.bezierCurveTo(560, 175, 585, 145, 620, 138);
      ctx.stroke();
      // Underline flourish
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(110, 224);
      ctx.quadraticCurveTo(360, 198, 608, 222);
      ctx.stroke();
      return c;
    }

    // Passport portrait sample
    c.width = 600;
    c.height = 760;
    const ctx = c.getContext('2d');
    const bg = ctx.createLinearGradient(0, 0, 0, 760);
    bg.addColorStop(0, '#EDF3FA');
    bg.addColorStop(1, '#D6E4F2');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 600, 760);

    // Subtle studio backlight
    const glow = ctx.createRadialGradient(300, 280, 40, 300, 280, 360);
    glow.addColorStop(0, 'rgba(255,255,255,0.85)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 600, 760);

    // Shoulders & blazer
    ctx.fillStyle = '#1E2D45';
    ctx.beginPath();
    ctx.moveTo(60, 760);
    ctx.quadraticCurveTo(85, 530, 225, 495);
    ctx.lineTo(375, 495);
    ctx.quadraticCurveTo(515, 530, 540, 760);
    ctx.closePath();
    ctx.fill();

    // Shirt collar
    ctx.fillStyle = '#F7FAFC';
    ctx.beginPath();
    ctx.moveTo(238, 495);
    ctx.lineTo(300, 635);
    ctx.lineTo(362, 495);
    ctx.closePath();
    ctx.fill();

    // Neck
    ctx.fillStyle = '#D9A782';
    ctx.fillRect(256, 420, 88, 95);
    ctx.fillStyle = 'rgba(130, 75, 42, 0.22)';
    ctx.beginPath();
    ctx.ellipse(300, 445, 48, 22, 0, 0, Math.PI * 2);
    ctx.fill();

    // Head
    ctx.fillStyle = '#E3B48F';
    ctx.beginPath();
    ctx.ellipse(300, 310, 108, 134, 0, 0, Math.PI * 2);
    ctx.fill();

    // Ears
    ctx.beginPath();
    ctx.ellipse(190, 320, 18, 34, -0.1, 0, Math.PI * 2);
    ctx.ellipse(410, 320, 18, 34, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Hair
    ctx.fillStyle = '#1B1D24';
    ctx.beginPath();
    ctx.moveTo(190, 295);
    ctx.bezierCurveTo(185, 165, 255, 140, 315, 142);
    ctx.bezierCurveTo(385, 145, 418, 195, 410, 300);
    ctx.quadraticCurveTo(395, 220, 338, 212);
    ctx.quadraticCurveTo(265, 200, 210, 248);
    ctx.closePath();
    ctx.fill();

    // Eyes & eyebrows
    ctx.fillStyle = '#1B1D24';
    ctx.beginPath();
    ctx.ellipse(258, 306, 11, 8, 0, 0, Math.PI * 2);
    ctx.ellipse(342, 306, 11, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#1B1D24';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(234, 282);
    ctx.quadraticCurveTo(258, 272, 282, 280);
    ctx.moveTo(318, 280);
    ctx.quadraticCurveTo(342, 272, 366, 282);
    ctx.stroke();

    // Nose & gentle smile
    ctx.strokeStyle = '#BA8663';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(300, 306);
    ctx.quadraticCurveTo(290, 352, 304, 362);
    ctx.stroke();

    ctx.strokeStyle = '#9C5C4E';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(268, 392);
    ctx.quadraticCurveTo(300, 410, 332, 392);
    ctx.stroke();

    // Watermark label indicating sample
    ctx.fillStyle = 'rgba(30, 45, 69, 0.35)';
    ctx.font = '600 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SAMPLE PHOTO', 300, 725);
    return c;
  }

  function bindDropzone(el, onFiles) {
    if (!el) return;
    ['dragenter', 'dragover'].forEach((ev) => {
      el.addEventListener(ev, (e) => {
        e.preventDefault();
        el.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      el.addEventListener(ev, (e) => {
        e.preventDefault();
        el.classList.remove('dragover');
      });
    });
    el.addEventListener('drop', (e) => {
      if (e.dataTransfer?.files?.length) {
        onFiles(Array.from(e.dataTransfer.files));
      }
    });
  }

  // Only run tool setup on index.html where workspace exists
  const workspace = document.getElementById('tool-workspace');
  if (!workspace) return;

  /* ========================================================================
     Tab Switcher with Hash Deep-Linking
     ======================================================================== */
  const tabBtns = document.querySelectorAll('.tool-tab');
  const tabPanels = document.querySelectorAll('.tool-panel');

  function activateTab(tabId, updateHash) {
    const targetBtn = Array.from(tabBtns).find((b) => b.dataset.tab === tabId);
    if (!targetBtn) return;

    tabBtns.forEach((b) => {
      const active = b.dataset.tab === tabId;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    tabPanels.forEach((p) => {
      p.classList.toggle('active', p.id === `panel-${tabId}`);
    });
    if (updateHash) {
      history.replaceState(null, '', `#${tabId}`);
    }
    // Refresh cropper box layout when switching back to resizer
    if (tabId === 'resizer' && resizerState.img) {
      requestAnimationFrame(() => renderCropBox());
    }
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab, true));
  });

  // Support footer / nav links to specific tool tabs
  document.querySelectorAll('[data-open-tab]').forEach((link) => {
    link.addEventListener('click', () => {
      activateTab(link.dataset.openTab, true);
      workspace.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  const initialHash = (window.location.hash || '').replace('#', '');
  if (['resizer', 'name-date', 'pdf-tools', 'converter'].includes(initialHash)) {
    activateTab(initialHash, false);
  }

  /* ========================================================================
     TOOL 1: Exam Photo & Signature Resizer + Interactive Aspect Cropper
     ======================================================================== */
  const resizerState = {
    img: null,
    origUrl: null,
    origName: 'exam-photo.jpg',
    origBytes: 0,
    origW: 0,
    origH: 0,
    aspectMode: 'passport', // 'passport' | 'signature' | 'free'
    aspect: 3.5 / 4.5,
    preset: 'cet-photo', // 'cet-photo' | 'signature' | 'custom'
    minKB: 20,
    maxKB: 50,
    targetKB: 42,
    outW: 413,
    outH: 531,
    // Crop rectangle stored in normalized 0..1 coordinates relative to source image
    crop: { x: 0.1, y: 0.05, w: 0.8, h: 0.8 },
    outBlob: null,
    outUrl: null,
    processTimer: null
  };

  const rDrop = document.getElementById('r-dropzone');
  const rInput = document.getElementById('r-file-input');
  const rEditor = document.getElementById('r-editor');
  const rSourceImg = document.getElementById('r-source-img');
  const rCropBox = document.getElementById('r-crop-box');
  const rCropBadge = document.getElementById('r-crop-badge');
  const rSlider = document.getElementById('r-kb-slider');
  const rSliderVal = document.getElementById('r-kb-val');
  const rPadCheck = document.getElementById('r-pad-min');
  const rBeforeImg = document.getElementById('r-before-img');
  const rAfterImg = document.getElementById('r-after-img');
  const rBeforeKB = document.getElementById('r-before-kb');
  const rAfterKB = document.getElementById('r-after-kb');
  const rBeforeDim = document.getElementById('r-before-dim');
  const rAfterDim = document.getElementById('r-after-dim');
  const rBeforeFmt = document.getElementById('r-before-fmt');
  const rAfterFmt = document.getElementById('r-after-fmt');
  const rStatus = document.getElementById('r-status');
  const rDownloadBtn = document.getElementById('r-download-btn');
  const rResetBtn = document.getElementById('r-reset-btn');
  const rSamplePhotoBtn = document.getElementById('r-sample-photo');
  const rSampleSigBtn = document.getElementById('r-sample-sig');

  function setAspectMode(mode) {
    resizerState.aspectMode = mode;
    if (mode === 'passport') {
      resizerState.aspect = 3.5 / 4.5;
      resizerState.outW = 413;
      resizerState.outH = 531;
      if (rCropBadge) rCropBadge.textContent = '3.5cm × 4.5cm';
    } else if (mode === 'signature') {
      resizerState.aspect = 3.5 / 1.5;
      resizerState.outW = 420;
      resizerState.outH = 180;
      if (rCropBadge) rCropBadge.textContent = '3.5cm × 1.5cm';
    } else {
      resizerState.aspect = null;
      if (rCropBadge) rCropBadge.textContent = 'Free Crop';
    }

    document.querySelectorAll('[data-r-aspect]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.rAspect === mode);
    });

    if (resizerState.img) {
      initCropForAspect();
      renderCropBox();
      scheduleResizerOutput();
    }
  }

  function applyPreset(preset) {
    resizerState.preset = preset;
    document.querySelectorAll('[data-r-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.rPreset === preset);
    });

    if (preset === 'cet-photo') {
      resizerState.minKB = 20;
      resizerState.maxKB = 50;
      resizerState.targetKB = 42;
      rSlider.min = 20;
      rSlider.max = 50;
      rSlider.value = 42;
      rSliderVal.textContent = '42 KB (20–50 KB)';
      setAspectMode('passport');
    } else if (preset === 'signature') {
      resizerState.minKB = 10;
      resizerState.maxKB = 20;
      resizerState.targetKB = 16;
      rSlider.min = 10;
      rSlider.max = 20;
      rSlider.value = 16;
      rSliderVal.textContent = '16 KB (10–20 KB)';
      setAspectMode('signature');
    } else {
      rSlider.min = 5;
      rSlider.max = 500;
      const val = parseInt(rSlider.value, 10) || 40;
      resizerState.minKB = 0;
      resizerState.maxKB = val;
      resizerState.targetKB = Math.max(5, Math.round(val * 0.92));
      rSliderVal.textContent = `Max ${val} KB`;
      scheduleResizerOutput();
    }
  }

  function initCropForAspect() {
    if (!resizerState.img) return;
    const iw = resizerState.origW;
    const ih = resizerState.origH;
    const imgRatio = iw / ih;
    let cw, ch;
    if (!resizerState.aspect) {
      cw = 0.88;
      ch = 0.88;
    } else {
      const normRatio = resizerState.aspect / imgRatio;
      if (normRatio > 1) {
        cw = 0.88;
        ch = cw / normRatio;
      } else {
        ch = 0.88;
        cw = ch * normRatio;
      }
      // Keep within bounds
      if (ch > 0.92) {
        const s = 0.92 / ch;
        ch *= s;
        cw *= s;
      }
      if (cw > 0.92) {
        const s = 0.92 / cw;
        cw *= s;
        ch *= s;
      }
    }
    resizerState.crop = {
      x: (1 - cw) / 2,
      y: (1 - ch) / 2,
      w: cw,
      h: ch
    };
  }

  function renderCropBox() {
    if (!resizerState.img || !rSourceImg) return;
    const w = rSourceImg.clientWidth;
    const h = rSourceImg.clientHeight;
    if (!w || !h) return;

    const c = resizerState.crop;
    rCropBox.style.left = `${c.x * w}px`;
    rCropBox.style.top = `${c.y * h}px`;
    rCropBox.style.width = `${c.w * w}px`;
    rCropBox.style.height = `${c.h * h}px`;
  }

  function loadIntoResizer(img, url, name, bytes, mimeLabel) {
    if (resizerState.origUrl && resizerState.origUrl.startsWith('blob:')) {
      URL.revokeObjectURL(resizerState.origUrl);
    }
    resizerState.img = img;
    resizerState.origUrl = url;
    resizerState.origName = name;
    resizerState.origBytes = bytes;
    resizerState.origW = img.naturalWidth || img.width;
    resizerState.origH = img.naturalHeight || img.height;

    rSourceImg.src = url;
    rBeforeImg.src = url;
    rBeforeKB.textContent = fmtKB(bytes);
    rBeforeDim.textContent = `${resizerState.origW}×${resizerState.origH}px`;
    rBeforeFmt.textContent = mimeLabel || 'IMAGE';

    rDrop.classList.add('hidden');
    rEditor.classList.remove('hidden');

    const finishSetup = () => {
      initCropForAspect();
      renderCropBox();
      scheduleResizerOutput(true);
    };

    if (rSourceImg.complete) requestAnimationFrame(finishSetup);
    else rSourceImg.onload = () => requestAnimationFrame(finishSetup);
  }

  async function handleResizerFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      toast('Please upload a JPG, PNG, or WebP image');
      return;
    }
    try {
      const { img, url } = await loadImageFromFile(file);
      const fmt = (file.type.split('/')[1] || 'IMG').toUpperCase().replace('JPEG', 'JPG');
      loadIntoResizer(img, url, file.name, file.size, fmt);
      toast('Image loaded — drag crop box to adjust');
    } catch (e) {
      toast(e.message);
    }
  }

  function scheduleResizerOutput(immediate) {
    if (!resizerState.img) return;
    clearTimeout(resizerState.processTimer);
    resizerState.processTimer = setTimeout(computeResizerOutput, immediate ? 10 : 120);
  }

  async function computeResizerOutput() {
    if (!resizerState.img) return;
    const c = resizerState.crop;
    const sx = Math.max(0, Math.round(c.x * resizerState.origW));
    const sy = Math.max(0, Math.round(c.y * resizerState.origH));
    const sw = Math.max(16, Math.min(resizerState.origW - sx, Math.round(c.w * resizerState.origW)));
    const sh = Math.max(16, Math.min(resizerState.origH - sy, Math.round(c.h * resizerState.origH)));

    let targetW, targetH;
    if (resizerState.aspectMode === 'passport') {
      targetW = 413;
      targetH = 531;
    } else if (resizerState.aspectMode === 'signature') {
      targetW = 420;
      targetH = 180;
    } else {
      targetW = Math.min(1200, sw);
      targetH = Math.round(targetW * (sh / sw));
    }

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const cctx = cropCanvas.getContext('2d');
    cctx.fillStyle = '#FFFFFF';
    cctx.fillRect(0, 0, sw, sh);
    cctx.drawImage(resizerState.img, sx, sy, sw, sh, 0, 0, sw, sh);

    const { blob, width, height, wasPadded } = await compressCanvasToTargetKB(cropCanvas, {
      targetW,
      targetH,
      minKB: resizerState.minKB,
      maxKB: resizerState.maxKB,
      targetKB: resizerState.targetKB,
      padToMin: rPadCheck.checked && resizerState.minKB > 0
    });

    if (resizerState.outUrl) URL.revokeObjectURL(resizerState.outUrl);
    resizerState.outBlob = blob;
    resizerState.outUrl = URL.createObjectURL(blob);

    rAfterImg.src = resizerState.outUrl;
    rAfterKB.textContent = fmtKB(blob.size);
    rAfterDim.textContent = `${width}×${height}px`;
    rAfterFmt.textContent = 'JPG';
    rDownloadBtn.disabled = false;

    const outKB = blob.size / 1024;
    const savedPct =
      resizerState.origBytes > 0
        ? Math.round((1 - blob.size / resizerState.origBytes) * 100)
        : 0;
    const deltaLabel =
      savedPct >= 0 ? `${savedPct}% smaller` : `${Math.abs(savedPct)}% adjusted for exam min KB`;

    if (resizerState.minKB > 0 && outKB >= resizerState.minKB && outKB <= resizerState.maxKB) {
      rStatus.className = 'status-banner';
      rStatus.innerHTML = `<span>Exam ready! Exact size <strong>${outKB.toFixed(1)} KB</strong> (within ${resizerState.minKB}–${resizerState.maxKB} KB)${wasPadded ? ' • padded cleanly for min KB rule' : ''}</span><span><strong>${deltaLabel}</strong></span>`;
    } else if (outKB <= resizerState.maxKB) {
      rStatus.className = 'status-banner';
      rStatus.innerHTML = `<span>Compressed to <strong>${outKB.toFixed(1)} KB</strong> (under ${resizerState.maxKB} KB limit)</span><span><strong>${deltaLabel}</strong></span>`;
    } else {
      rStatus.className = 'status-banner warn';
      rStatus.innerHTML = `<span>Closest achievable size: <strong>${outKB.toFixed(1)} KB</strong>. Try a slightly higher limit or smaller crop.</span><span><strong>${width}×${height}px</strong></span>`;
    }
  }

  // Interactive Pointer drag/resize crop box
  if (rCropBox) {
    let drag = null;

    rCropBox.addEventListener('pointerdown', (e) => {
      if (!resizerState.img) return;
      e.preventDefault();
      e.stopPropagation();
      const handle = e.target.closest('.crop-handle');
      const mode = handle ? handle.dataset.handle : 'move';
      const rectW = rSourceImg.clientWidth;
      const rectH = rSourceImg.clientHeight;
      if (!rectW || !rectH) return;

      drag = {
        mode,
        startX: e.clientX,
        startY: e.clientY,
        rectW,
        rectH,
        orig: { ...resizerState.crop }
      };
      rCropBox.setPointerCapture(e.pointerId);
    });

    rCropBox.addEventListener('pointermove', (e) => {
      if (!drag) return;
      e.preventDefault();
      const dx = (e.clientX - drag.startX) / drag.rectW;
      const dy = (e.clientY - drag.startY) / drag.rectH;
      const o = drag.orig;
      const c = { ...o };
      const minSize = 0.14;

      if (drag.mode === 'move') {
        c.x = Math.max(0, Math.min(1 - o.w, o.x + dx));
        c.y = Math.max(0, Math.min(1 - o.h, o.y + dy));
      } else {
        const aspectNorm = resizerState.aspect
          ? resizerState.aspect / (resizerState.origW / resizerState.origH)
          : null;

        let newX = o.x;
        let newY = o.y;
        let newW = o.w;
        let newH = o.h;

        if (drag.mode.includes('e')) newW = o.w + dx;
        if (drag.mode.includes('w')) {
          newW = o.w - dx;
          newX = o.x + dx;
        }
        if (drag.mode.includes('s')) newH = o.h + dy;
        if (drag.mode.includes('n')) {
          newH = o.h - dy;
          newY = o.y + dy;
        }

        if (aspectNorm) {
          // Lock width/height strictly to aspect ratio
          if (Math.abs(dx) >= Math.abs(dy)) {
            newW = Math.max(minSize, newW);
            newH = newW / aspectNorm;
          } else {
            newH = Math.max(minSize, newH);
            newW = newH * aspectNorm;
          }
          // Anchor opposite corner
          if (drag.mode.includes('w')) newX = o.x + o.w - newW;
          if (drag.mode.includes('n')) newY = o.y + o.h - newH;

          // Clamp within [0, 1] preserving aspect
          if (newX < 0) {
            newX = 0;
            newW = Math.min(newW, o.x + o.w);
            newH = newW / aspectNorm;
            if (drag.mode.includes('n')) newY = o.y + o.h - newH;
          }
          if (newY < 0) {
            newY = 0;
            newH = Math.min(newH, o.y + o.h);
            newW = newH * aspectNorm;
            if (drag.mode.includes('w')) newX = o.x + o.w - newW;
          }
          if (newX + newW > 1) {
            newW = 1 - newX;
            newH = newW / aspectNorm;
            if (drag.mode.includes('n')) newY = o.y + o.h - newH;
          }
          if (newY + newH > 1) {
            newH = 1 - newY;
            newW = newH * aspectNorm;
            if (drag.mode.includes('w')) newX = o.x + o.w - newW;
          }
        } else {
          // Free crop clamp
          newW = Math.max(minSize, newW);
          newH = Math.max(minSize, newH);
          if (newX < 0) { newW += newX; newX = 0; }
          if (newY < 0) { newH += newY; newY = 0; }
          if (newX + newW > 1) newW = 1 - newX;
          if (newY + newH > 1) newH = 1 - newY;
        }

        c.x = newX;
        c.y = newY;
        c.w = Math.max(minSize * 0.5, newW);
        c.h = Math.max(minSize * 0.5, newH);
      }

      resizerState.crop = c;
      renderCropBox();
    });

    const endDrag = () => {
      if (!drag) return;
      drag = null;
      scheduleResizerOutput(true);
    };
    rCropBox.addEventListener('pointerup', endDrag);
    rCropBox.addEventListener('pointercancel', endDrag);
  }

  window.addEventListener('resize', () => {
    if (resizerState.img) renderCropBox();
  }, { passive: true });

  bindDropzone(rDrop, (files) => handleResizerFile(files[0]));
  rInput?.addEventListener('change', (e) => {
    if (e.target.files?.[0]) handleResizerFile(e.target.files[0]);
    e.target.value = '';
  });

  document.querySelectorAll('[data-r-aspect]').forEach((btn) => {
    btn.addEventListener('click', () => setAspectMode(btn.dataset.rAspect));
  });

  document.querySelectorAll('[data-r-preset]').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.rPreset));
  });

  rSlider?.addEventListener('input', () => {
    const val = parseInt(rSlider.value, 10);
    if (resizerState.preset === 'custom') {
      resizerState.minKB = 0;
      resizerState.maxKB = val;
      resizerState.targetKB = Math.max(5, Math.round(val * 0.94));
      rSliderVal.textContent = `Max ${val} KB`;
    } else if (resizerState.preset === 'cet-photo') {
      const clamped = Math.max(20, Math.min(50, val));
      resizerState.targetKB = clamped;
      rSliderVal.textContent = `${clamped} KB (20–50 KB)`;
    } else {
      const clamped = Math.max(10, Math.min(20, val));
      resizerState.targetKB = clamped;
      rSliderVal.textContent = `${clamped} KB (10–20 KB)`;
    }
    scheduleResizerOutput();
  });

  rPadCheck?.addEventListener('change', () => scheduleResizerOutput(true));

  rDownloadBtn?.addEventListener('click', () => {
    if (!resizerState.outBlob) return;
    const suffix = resizerState.aspectMode === 'signature' ? 'signature' : 'photo';
    downloadBlob(resizerState.outBlob, `${baseName(resizerState.origName)}-${suffix}.jpg`);
    toast(`Downloaded ${fmtKB(resizerState.outBlob.size)} JPG`);
  });

  rResetBtn?.addEventListener('click', () => {
    if (resizerState.origUrl && resizerState.origUrl.startsWith('blob:')) {
      URL.revokeObjectURL(resizerState.origUrl);
    }
    if (resizerState.outUrl) URL.revokeObjectURL(resizerState.outUrl);
    resizerState.img = null;
    resizerState.outBlob = null;
    rEditor.classList.add('hidden');
    rDrop.classList.remove('hidden');
    rDownloadBtn.disabled = true;
    rBeforeImg.removeAttribute('src');
    rAfterImg.removeAttribute('src');
    rBeforeKB.textContent = '—';
    rAfterKB.textContent = '—';
    rBeforeDim.textContent = '—';
    rAfterDim.textContent = '—';
    rStatus.className = 'status-banner hidden';
  });

  async function loadResizerSample(kind) {
    const c = generateSampleCanvas(kind);
    const blob = await canvasToBlob(c, 'image/jpeg', 0.94);
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      loadIntoResizer(
        img,
        url,
        kind === 'signature' ? 'sample-signature.jpg' : 'sample-passport-photo.jpg',
        blob.size,
        'JPG'
      );
      applyPreset(kind === 'signature' ? 'signature' : 'cet-photo');
      toast(`Loaded sample ${kind} — try dragging the crop handles!`);
    };
    img.src = url;
  }

  rSamplePhotoBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    loadResizerSample('portrait');
  });
  rSampleSigBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    loadResizerSample('signature');
  });

  /* ========================================================================
     TOOL 2: Name & Date on Passport Photo Maker (SSC / UPSC / CET Rules)
     ======================================================================== */
  const dopState = {
    img: null,
    origUrl: null,
    origName: 'passport-name-date.jpg',
    outBlob: null
  };

  const dDrop = document.getElementById('d-dropzone');
  const dInput = document.getElementById('d-file-input');
  const dNameInput = document.getElementById('d-name-input');
  const dDateInput = document.getElementById('d-date-input');
  const dDateFmt = document.getElementById('d-date-format');
  const dPrefixToggle = document.getElementById('d-prefix-dop');
  const dUpperToggle = document.getElementById('d-uppercase');
  const dCompressToggle = document.getElementById('d-under-50');
  const dCanvas = document.getElementById('d-canvas');
  const dOutputInfo = document.getElementById('d-output-info');
  const dDownloadBtn = document.getElementById('d-download-btn');
  const dSampleBtn = document.getElementById('d-sample-btn');
  const dChangeBtn = document.getElementById('d-change-btn');

  // Set default date to today
  if (dDateInput && !dDateInput.value) {
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    dDateInput.value = `${yyyy}-${mm}-${dd}`;
  }

  function formatDOPDate(iso, style) {
    if (!iso) return 'DD-MM-YYYY';
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const dd = String(d).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    if (style === 'dmy-slash') return `${dd}/${mm}/${y}`;
    if (style === 'd-mon-y') return `${dd} ${months[m - 1]} ${y}`;
    return `${dd}-${mm}-${y}`;
  }

  let dopTimer = null;
  function scheduleDOPRender(immediate) {
    clearTimeout(dopTimer);
    dopTimer = setTimeout(renderDOPCanvas, immediate ? 5 : 100);
  }

  async function renderDOPCanvas() {
    if (!dCanvas) return;
    const W = 413; // 3.5cm @ 300 DPI
    const H = 531; // 4.5cm @ 300 DPI
    const stripH = 104;
    dCanvas.width = W;
    dCanvas.height = H;
    const ctx = dCanvas.getContext('2d');

    // Background white
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Draw photo area (cover-fit neatly above the white strip)
    const photoH = H - stripH;
    if (dopState.img) {
      const iw = dopState.img.naturalWidth || dopState.img.width;
      const ih = dopState.img.naturalHeight || dopState.img.height;
      const imgRatio = iw / ih;
      const boxRatio = W / photoH;
      let sx = 0, sy = 0, sw = iw, sh = ih;
      if (imgRatio > boxRatio) {
        sw = ih * boxRatio;
        sx = (iw - sw) / 2;
      } else {
        sh = iw / boxRatio;
        sy = Math.max(0, (ih - sh) * 0.25); // bias slightly toward face/head
      }
      ctx.drawImage(dopState.img, sx, sy, sw, sh, 0, 0, W, photoH);
    } else {
      // Placeholder preview before upload
      const g = ctx.createLinearGradient(0, 0, 0, photoH);
      g.addColorStop(0, '#E8EFF6');
      g.addColorStop(1, '#CEDBE8');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, photoH);
      ctx.fillStyle = '#6B7E94';
      ctx.font = '600 18px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Upload your passport photo', W / 2, photoH / 2 - 6);
      ctx.font = '400 14px Inter, sans-serif';
      ctx.fillText('3.5cm × 4.5cm exam canvas', W / 2, photoH / 2 + 18);
    }

    // Crisp pure-white bottom strip
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, photoH, W, stripH);

    // Subtle hairline separator matching printed studio photos
    ctx.fillStyle = '#DCE2E8';
    ctx.fillRect(0, photoH, W, 1);

    // Candidate Name (auto-fit so long names stay sharp and inside margins)
    let rawName = (dNameInput?.value || 'CANDIDATE NAME').trim() || 'CANDIDATE NAME';
    if (dUpperToggle?.checked) rawName = rawName.toUpperCase();

    const formattedDate = formatDOPDate(dDateInput?.value, dDateFmt?.value || 'dmy-dash');
    const dateText = (dPrefixToggle?.checked ? 'DOP: ' : '') + formattedDate;

    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let nameFont = 30;
    const maxTextW = W - 26;
    do {
      ctx.font = `700 ${nameFont}px "Inter", "Arial", sans-serif`;
      if (ctx.measureText(rawName).width <= maxTextW || nameFont <= 16) break;
      nameFont -= 1;
    } while (nameFont > 15);
    ctx.fillText(rawName, W / 2, photoH + 34, maxTextW);

    let dateFont = 25;
    ctx.font = `700 ${dateFont}px "Inter", "Arial", sans-serif`;
    while (ctx.measureText(dateText).width > maxTextW && dateFont > 15) {
      dateFont -= 1;
      ctx.font = `700 ${dateFont}px "Inter", "Arial", sans-serif`;
    }
    ctx.fillText(dateText, W / 2, photoH + 74, maxTextW);

    // Export blob (compressed under 50KB if checked)
    if (dCompressToggle?.checked) {
      const res = await compressCanvasToTargetKB(dCanvas, {
        targetW: W,
        targetH: H,
        minKB: 20,
        maxKB: 50,
        targetKB: 44,
        padToMin: true
      });
      dopState.outBlob = res.blob;
      dOutputInfo.textContent = `${fmtKB(res.blob.size)} • ${res.width}×${res.height}px • JPG (≤50KB)`;
    } else {
      const blob = await canvasToBlob(dCanvas, 'image/jpeg', 0.94);
      dopState.outBlob = blob;
      dOutputInfo.textContent = `${fmtKB(blob.size)} • ${W}×${H}px • JPG (High Quality)`;
    }
  }

  async function handleDOPFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      toast('Please upload a JPG, PNG, or WebP photo');
      return;
    }
    try {
      const { img, url } = await loadImageFromFile(file);
      if (dopState.origUrl && dopState.origUrl.startsWith('blob:')) {
        URL.revokeObjectURL(dopState.origUrl);
      }
      dopState.img = img;
      dopState.origUrl = url;
      dopState.origName = file.name;
      dDrop.classList.add('hidden');
      dChangeBtn.classList.remove('hidden');
      dDownloadBtn.disabled = false;
      scheduleDOPRender(true);
      toast('Photo added — live Name & Date strip generated!');
    } catch (e) {
      toast(e.message);
    }
  }

  bindDropzone(dDrop, (files) => handleDOPFile(files[0]));
  dInput?.addEventListener('change', (e) => {
    if (e.target.files?.[0]) handleDOPFile(e.target.files[0]);
    e.target.value = '';
  });

  dChangeBtn?.addEventListener('click', () => dInput?.click());

  [dNameInput, dDateInput, dDateFmt, dPrefixToggle, dUpperToggle, dCompressToggle].forEach((el) => {
    el?.addEventListener('input', () => scheduleDOPRender());
    el?.addEventListener('change', () => scheduleDOPRender(true));
  });

  dSampleBtn?.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const c = generateSampleCanvas('portrait');
    const blob = await canvasToBlob(c, 'image/jpeg', 0.94);
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      dopState.img = img;
      dopState.origUrl = url;
      dopState.origName = 'sample-passport.jpg';
      if (!dNameInput.value.trim()) dNameInput.value = 'AARAV SHARMA';
      dDrop.classList.add('hidden');
      dChangeBtn.classList.remove('hidden');
      dDownloadBtn.disabled = false;
      scheduleDOPRender(true);
      toast('Loaded sample photo with Name & Date strip');
    };
    img.src = url;
  });

  dDownloadBtn?.addEventListener('click', () => {
    if (!dopState.outBlob) return;
    downloadBlob(dopState.outBlob, `${baseName(dopState.origName)}-name-date.jpg`);
    toast(`Downloaded ${fmtKB(dopState.outBlob.size)} exam photo`);
  });

  // Render initial placeholder preview
  renderDOPCanvas();

  /* ========================================================================
     TOOL 3: Multi-Image to PDF & PDF Merger (jsPDF + pdf-lib)
     ======================================================================== */
  const pdfModeBtns = document.querySelectorAll('[data-pdf-mode]');
  const imgPdfPane = document.getElementById('pdf-mode-images');
  const mergePdfPane = document.getElementById('pdf-mode-merge');

  pdfModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.pdfMode;
      pdfModeBtns.forEach((b) => b.classList.toggle('active', b.dataset.pdfMode === m));
      imgPdfPane.classList.toggle('hidden', m !== 'images');
      mergePdfPane.classList.toggle('hidden', m !== 'merge');
    });
  });

  // Sub-mode A: Images -> PDF
  const imgQueue = []; // { id, file, url, img, w, h }
  let imgQueueId = 1;
  const pImgDrop = document.getElementById('p-img-drop');
  const pImgInput = document.getElementById('p-img-input');
  const pImgList = document.getElementById('p-img-list');
  const pImgCount = document.getElementById('p-img-count');
  const pImgBuildBtn = document.getElementById('p-img-build');
  const pImgClearBtn = document.getElementById('p-img-clear');
  const pPageSize = document.getElementById('p-page-size');
  const pOrientation = document.getElementById('p-orientation');
  const pMargin = document.getElementById('p-margin');
  const pImgProgress = document.getElementById('p-img-progress');
  const pImgProgressFill = document.getElementById('p-img-progress-fill');
  const pImgProgressText = document.getElementById('p-img-progress-text');

  function renderImgQueue() {
    pImgList.innerHTML = '';
    pImgCount.textContent = imgQueue.length ? `${imgQueue.length} image${imgQueue.length > 1 ? 's' : ''} queued` : 'No images added yet';
    pImgBuildBtn.disabled = imgQueue.length === 0;
    pImgClearBtn.disabled = imgQueue.length === 0;

    imgQueue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.draggable = true;
      row.innerHTML = `
        <div class="file-thumb"><img src="${item.url}" alt=""></div>
        <div class="file-info">
          <div class="file-name"></div>
          <div class="file-sub">Page ${idx + 1} • ${item.w}×${item.h}px • ${fmtKB(item.file.size)}</div>
        </div>
        <div class="file-actions">
          <button type="button" class="icon-btn" title="Move Up" data-act="up" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="icon-btn" title="Move Down" data-act="down" ${idx === imgQueue.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="icon-btn danger" title="Remove" data-act="remove">×</button>
        </div>
      `;
      row.querySelector('.file-name').textContent = item.file.name;

      row.querySelector('[data-act="up"]').addEventListener('click', () => {
        if (idx === 0) return;
        [imgQueue[idx - 1], imgQueue[idx]] = [imgQueue[idx], imgQueue[idx - 1]];
        renderImgQueue();
      });
      row.querySelector('[data-act="down"]').addEventListener('click', () => {
        if (idx === imgQueue.length - 1) return;
        [imgQueue[idx + 1], imgQueue[idx]] = [imgQueue[idx], imgQueue[idx + 1]];
        renderImgQueue();
      });
      row.querySelector('[data-act="remove"]').addEventListener('click', () => {
        URL.revokeObjectURL(item.url);
        imgQueue.splice(idx, 1);
        renderImgQueue();
      });

      // Drag reorder
      row.addEventListener('dragstart', (e) => {
        row.classList.add('dragging');
        e.dataTransfer.setData('text/plain', String(idx));
      });
      row.addEventListener('dragend', () => row.classList.remove('dragging'));
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = parseInt(e.dataTransfer.getData('text/plain'), 10);
        if (Number.isNaN(from) || from === idx) return;
        const [moved] = imgQueue.splice(from, 1);
        imgQueue.splice(idx, 0, moved);
        renderImgQueue();
      });

      pImgList.appendChild(row);
    });
  }

  async function addPdfImages(files) {
    const valid = files.filter((f) => f.type.startsWith('image/'));
    if (!valid.length) {
      toast('Please select JPG, PNG, or WebP images');
      return;
    }
    for (const file of valid) {
      try {
        const { img, url } = await loadImageFromFile(file);
        imgQueue.push({
          id: imgQueueId++,
          file,
          url,
          img,
          w: img.naturalWidth,
          h: img.naturalHeight
        });
      } catch (e) {
        console.warn(e);
      }
    }
    renderImgQueue();
    toast(`Added ${valid.length} image${valid.length > 1 ? 's' : ''} to PDF queue`);
  }

  bindDropzone(pImgDrop, addPdfImages);
  pImgInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) addPdfImages(Array.from(e.target.files));
    e.target.value = '';
  });

  pImgClearBtn?.addEventListener('click', () => {
    imgQueue.forEach((i) => URL.revokeObjectURL(i.url));
    imgQueue.length = 0;
    renderImgQueue();
  });

  pImgBuildBtn?.addEventListener('click', async () => {
    if (!imgQueue.length) return;
    if (!window.jspdf || !window.jspdf.jsPDF) {
      toast('jsPDF library failed to load — please check your internet connection and reload.');
      return;
    }

    const { jsPDF } = window.jspdf;
    const sizeMode = pPageSize.value; // 'a4' | 'letter' | 'fit'
    const orientMode = pOrientation.value; // 'auto' | 'p' | 'l'
    const marginMM = parseFloat(pMargin.value) || 0;

    pImgBuildBtn.disabled = true;
    pImgProgress.classList.add('active');
    pImgProgressFill.style.width = '8%';
    pImgProgressText.textContent = 'Preparing PDF pages locally…';

    try {
      let pdf = null;

      for (let i = 0; i < imgQueue.length; i++) {
        const item = imgQueue[i];
        const pct = Math.round(((i + 0.5) / imgQueue.length) * 90);
        pImgProgressFill.style.width = `${pct}%`;
        pImgProgressText.textContent = `Embedding page ${i + 1} of ${imgQueue.length}…`;

        // Draw onto canvas so WebP/EXIF/transparent PNGs embed cleanly as JPEG
        const c = document.createElement('canvas');
        const maxSide = 1800;
        const ratio = Math.min(1, maxSide / Math.max(item.w, item.h));
        c.width = Math.max(1, Math.round(item.w * ratio));
        c.height = Math.max(1, Math.round(item.h * ratio));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(item.img, 0, 0, c.width, c.height);
        const dataUrl = c.toDataURL('image/jpeg', 0.88);

        let pageOrient = orientMode;
        if (pageOrient === 'auto') pageOrient = item.w > item.h ? 'l' : 'p';

        let pageFormat = sizeMode;
        if (sizeMode === 'fit') {
          // Convert px to mm at 150 DPI
          const wMM = Math.max(40, (c.width / 150) * 25.4);
          const hMM = Math.max(40, (c.height / 150) * 25.4);
          pageFormat = [wMM, hMM];
          pageOrient = wMM > hMM ? 'l' : 'p';
        }

        if (!pdf) {
          pdf = new jsPDF({ orientation: pageOrient, unit: 'mm', format: pageFormat, compress: true });
        } else {
          pdf.addPage(pageFormat, pageOrient);
        }

        const pageW = pdf.internal.pageSize.getWidth();
        const pageH = pdf.internal.pageSize.getHeight();
        const m = sizeMode === 'fit' ? 0 : marginMM;
        const availW = Math.max(10, pageW - m * 2);
        const availH = Math.max(10, pageH - m * 2);
        const imgRatio = c.width / c.height;
        const boxRatio = availW / availH;

        let drawW = availW;
        let drawH = availH;
        if (imgRatio > boxRatio) {
          drawH = availW / imgRatio;
        } else {
          drawW = availH * imgRatio;
        }
        const x = (pageW - drawW) / 2;
        const y = (pageH - drawH) / 2;
        pdf.addImage(dataUrl, 'JPEG', x, y, drawW, drawH, undefined, 'FAST');
      }

      pImgProgressFill.style.width = '100%';
      const blob = pdf.output('blob');
      pImgProgressText.textContent = `Done! ${imgQueue.length}-page PDF ready (${fmtKB(blob.size)})`;
      downloadBlob(blob, `FormSnap-Combined-${imgQueue.length}-Pages.pdf`);
      toast(`Created PDF (${fmtKB(blob.size)})!`);
    } catch (err) {
      toast('Error creating PDF: ' + (err.message || err));
      pImgProgressText.textContent = 'Could not generate PDF.';
    } finally {
      pImgBuildBtn.disabled = imgQueue.length === 0;
    }
  });

  // Sub-mode B: Merge PDFs (pdf-lib)
  const pdfQueue = []; // { file, bytes, pages }
  const pMergeDrop = document.getElementById('p-merge-drop');
  const pMergeInput = document.getElementById('p-merge-input');
  const pMergeList = document.getElementById('p-merge-list');
  const pMergeCount = document.getElementById('p-merge-count');
  const pMergeBtn = document.getElementById('p-merge-build');
  const pMergeClearBtn = document.getElementById('p-merge-clear');
  const pMergeProgress = document.getElementById('p-merge-progress');
  const pMergeProgressFill = document.getElementById('p-merge-progress-fill');
  const pMergeProgressText = document.getElementById('p-merge-progress-text');

  function renderPdfQueue() {
    pMergeList.innerHTML = '';
    const totalPages = pdfQueue.reduce((sum, q) => sum + (q.pages || 0), 0);
    pMergeCount.textContent = pdfQueue.length
      ? `${pdfQueue.length} PDF${pdfQueue.length > 1 ? 's' : ''} • ${totalPages} total page${totalPages === 1 ? '' : 's'}`
      : 'Add 2 or more PDF files to merge';
    pMergeBtn.disabled = pdfQueue.length < 2;
    pMergeClearBtn.disabled = pdfQueue.length === 0;

    pdfQueue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'file-item';
      row.draggable = true;
      row.innerHTML = `
        <div class="file-thumb">PDF</div>
        <div class="file-info">
          <div class="file-name"></div>
          <div class="file-sub">${item.pages || '?'} page${item.pages === 1 ? '' : 's'} • ${fmtKB(item.file.size)}</div>
        </div>
        <div class="file-actions">
          <button type="button" class="icon-btn" title="Move Up" data-act="up" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="icon-btn" title="Move Down" data-act="down" ${idx === pdfQueue.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="icon-btn danger" title="Remove" data-act="remove">×</button>
        </div>
      `;
      row.querySelector('.file-name').textContent = item.file.name;

      row.querySelector('[data-act="up"]').addEventListener('click', () => {
        if (idx === 0) return;
        [pdfQueue[idx - 1], pdfQueue[idx]] = [pdfQueue[idx], pdfQueue[idx - 1]];
        renderPdfQueue();
      });
      row.querySelector('[data-act="down"]').addEventListener('click', () => {
        if (idx === pdfQueue.length - 1) return;
        [pdfQueue[idx + 1], pdfQueue[idx]] = [pdfQueue[idx], pdfQueue[idx + 1]];
        renderPdfQueue();
      });
      row.querySelector('[data-act="remove"]').addEventListener('click', () => {
        pdfQueue.splice(idx, 1);
        renderPdfQueue();
      });

      row.addEventListener('dragstart', (e) => {
        row.classList.add('dragging');
        e.dataTransfer.setData('text/plain', String(idx));
      });
      row.addEventListener('dragend', () => row.classList.remove('dragging'));
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = parseInt(e.dataTransfer.getData('text/plain'), 10);
        if (Number.isNaN(from) || from === idx) return;
        const [moved] = pdfQueue.splice(from, 1);
        pdfQueue.splice(idx, 0, moved);
        renderPdfQueue();
      });

      pMergeList.appendChild(row);
    });
  }

  async function addPdfFiles(files) {
    const valid = files.filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    if (!valid.length) {
      toast('Please choose valid PDF files');
      return;
    }
    if (!window.PDFLib) {
      toast('pdf-lib library failed to load — please check your internet connection and reload.');
      return;
    }
    for (const file of valid) {
      try {
        const bytes = await file.arrayBuffer();
        const doc = await window.PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
        pdfQueue.push({ file, bytes, pages: doc.getPageCount() });
      } catch (err) {
        toast(`Could not read ${file.name}`);
      }
    }
    renderPdfQueue();
  }

  bindDropzone(pMergeDrop, addPdfFiles);
  pMergeInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) addPdfFiles(Array.from(e.target.files));
    e.target.value = '';
  });

  pMergeClearBtn?.addEventListener('click', () => {
    pdfQueue.length = 0;
    renderPdfQueue();
  });

  pMergeBtn?.addEventListener('click', async () => {
    if (pdfQueue.length < 2) return;
    if (!window.PDFLib) {
      toast('pdf-lib library is unavailable — check your connection.');
      return;
    }

    pMergeBtn.disabled = true;
    pMergeProgress.classList.add('active');
    pMergeProgressFill.style.width = '10%';
    pMergeProgressText.textContent = 'Merging PDF pages locally…';

    try {
      const merged = await window.PDFLib.PDFDocument.create();
      for (let i = 0; i < pdfQueue.length; i++) {
        const pct = Math.round(((i + 0.5) / pdfQueue.length) * 85);
        pMergeProgressFill.style.width = `${pct}%`;
        pMergeProgressText.textContent = `Copying pages from file ${i + 1} of ${pdfQueue.length}…`;
        const src = await window.PDFLib.PDFDocument.load(pdfQueue[i].bytes, {
          ignoreEncryption: true
        });
        const copied = await merged.copyPages(src, src.getPageIndices());
        copied.forEach((p) => merged.addPage(p));
      }
      const outBytes = await merged.save();
      const blob = new Blob([outBytes], { type: 'application/pdf' });
      pMergeProgressFill.style.width = '100%';
      pMergeProgressText.textContent = `Merged ${merged.getPageCount()} pages (${fmtKB(blob.size)})`;
      downloadBlob(blob, `FormSnap-Merged-${merged.getPageCount()}-Pages.pdf`);
      toast(`Merged PDF ready (${fmtKB(blob.size)})!`);
    } catch (err) {
      toast('Merge failed: ' + (err.message || err));
      pMergeProgressText.textContent = 'Could not merge these PDFs.';
    } finally {
      pMergeBtn.disabled = pdfQueue.length < 2;
    }
  });

  /* ========================================================================
     TOOL 4: Instant Image Format Converter (JPG / PNG / WebP)
     ======================================================================== */
  const convQueue = []; // { file, img, url, w, h, outBlob, outUrl, outMime, outExt }
  const cDrop = document.getElementById('c-dropzone');
  const cInput = document.getElementById('c-file-input');
  const cFormat = document.getElementById('c-format');
  const cQuality = document.getElementById('c-quality');
  const cQualityVal = document.getElementById('c-quality-val');
  const cQualityWrap = document.getElementById('c-quality-wrap');
  const cBgWrap = document.getElementById('c-bg-wrap');
  const cBgColor = document.getElementById('c-bg-color');
  const cList = document.getElementById('c-list');
  const cConvertAllBtn = document.getElementById('c-download-all');
  const cClearBtn = document.getElementById('c-clear-btn');

  function getFormatMeta(fmt) {
    if (fmt === 'png') return { mime: 'image/png', ext: 'png', label: 'PNG' };
    if (fmt === 'webp') return { mime: 'image/webp', ext: 'webp', label: 'WebP' };
    return { mime: 'image/jpeg', ext: 'jpg', label: 'JPG' };
  }

  function syncConverterControls() {
    const fmt = cFormat.value;
    cQualityWrap.classList.toggle('hidden', fmt === 'png');
    cBgWrap.classList.toggle('hidden', fmt !== 'jpeg');
  }

  async function convertItem(item) {
    const meta = getFormatMeta(cFormat.value);
    const quality = (parseInt(cQuality.value, 10) || 90) / 100;
    const c = document.createElement('canvas');
    c.width = item.w;
    c.height = item.h;
    const ctx = c.getContext('2d');
    if (meta.mime === 'image/jpeg') {
      ctx.fillStyle = cBgColor.value || '#FFFFFF';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(item.img, 0, 0);
    const blob = await canvasToBlob(c, meta.mime, meta.mime === 'image/png' ? undefined : quality);
    if (item.outUrl) URL.revokeObjectURL(item.outUrl);
    item.outBlob = blob;
    item.outUrl = URL.createObjectURL(blob);
    item.outExt = meta.ext;
    item.outLabel = meta.label;
  }

  function renderConvQueue() {
    cList.innerHTML = '';
    cConvertAllBtn.disabled = convQueue.length === 0;
    cClearBtn.disabled = convQueue.length === 0;

    convQueue.forEach((item, idx) => {
      const origExt = (item.file.type.split('/')[1] || 'IMG').toUpperCase().replace('JPEG', 'JPG');
      const row = document.createElement('div');
      row.className = 'file-item';
      row.innerHTML = `
        <div class="file-thumb"><img src="${item.url}" alt=""></div>
        <div class="file-info">
          <div class="file-name"></div>
          <div class="file-sub">${origExt} ${fmtKB(item.file.size)} → <span class="emerald">${item.outLabel || '…'} ${item.outBlob ? fmtKB(item.outBlob.size) : 'converting'}</span></div>
        </div>
        <div class="file-actions">
          <button type="button" class="btn btn-primary btn-sm" data-act="dl" ${item.outBlob ? '' : 'disabled'}>Download</button>
          <button type="button" class="icon-btn danger" title="Remove" data-act="remove">×</button>
        </div>
      `;
      row.querySelector('.file-name').textContent = item.file.name;
      row.querySelector('[data-act="dl"]').addEventListener('click', () => {
        if (!item.outBlob) return;
        downloadBlob(item.outBlob, `${baseName(item.file.name)}.${item.outExt}`);
        toast(`Saved ${baseName(item.file.name)}.${item.outExt}`);
      });
      row.querySelector('[data-act="remove"]').addEventListener('click', () => {
        URL.revokeObjectURL(item.url);
        if (item.outUrl) URL.revokeObjectURL(item.outUrl);
        convQueue.splice(idx, 1);
        renderConvQueue();
      });
      cList.appendChild(row);
    });
  }

  async function reconvertAll() {
    for (const item of convQueue) {
      await convertItem(item);
    }
    renderConvQueue();
  }

  async function addConvFiles(files) {
    const valid = files.filter((f) => f.type.startsWith('image/'));
    if (!valid.length) {
      toast('Please choose JPG, PNG, or WebP images');
      return;
    }
    for (const file of valid) {
      try {
        const { img, url } = await loadImageFromFile(file);
        const item = {
          file,
          img,
          url,
          w: img.naturalWidth,
          h: img.naturalHeight,
          outBlob: null,
          outUrl: null,
          outExt: 'jpg',
          outLabel: 'JPG'
        };
        convQueue.push(item);
        await convertItem(item);
      } catch (e) {
        console.warn(e);
      }
    }
    renderConvQueue();
    toast(`Converted ${valid.length} image${valid.length > 1 ? 's' : ''} cleanly!`);
  }

  bindDropzone(cDrop, addConvFiles);
  cInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) addConvFiles(Array.from(e.target.files));
    e.target.value = '';
  });

  document.querySelectorAll('[data-c-fmt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      cFormat.value = btn.dataset.cFmt;
      document.querySelectorAll('[data-c-fmt]').forEach((b) => {
        b.classList.toggle('active', b.dataset.cFmt === btn.dataset.cFmt);
      });
      syncConverterControls();
      reconvertAll();
    });
  });

  cQuality?.addEventListener('input', () => {
    cQualityVal.textContent = `${cQuality.value}%`;
  });
  cQuality?.addEventListener('change', reconvertAll);
  cBgColor?.addEventListener('input', reconvertAll);

  cConvertAllBtn?.addEventListener('click', () => {
    if (!convQueue.length) return;
    convQueue.forEach((item, i) => {
      if (!item.outBlob) return;
      setTimeout(() => {
        downloadBlob(item.outBlob, `${baseName(item.file.name)}.${item.outExt}`);
      }, i * 180);
    });
    toast(`Downloading ${convQueue.length} converted file${convQueue.length > 1 ? 's' : ''}…`);
  });

  cClearBtn?.addEventListener('click', () => {
    convQueue.forEach((item) => {
      URL.revokeObjectURL(item.url);
      if (item.outUrl) URL.revokeObjectURL(item.outUrl);
    });
    convQueue.length = 0;
    renderConvQueue();
  });

  syncConverterControls();
})();
