/**
 * DELTA ENGINE — Standalone Multi-Venue Population Density Charts Wall & Map
 *
 * Completely isolated from YouTube Lives / single-cam CCTV HUD.
 * Renders multi-screen venue monitoring tiles and rolling 2D Canvas sparklines
 * using tiny telemetry vector payloads (0 extra video decoders, ~0.4ms render).
 */

(function () {
  const MAX_SPARK_POINTS = 36;
  let activeMatrix = null;
  let selectedVenueId = 'ALL';
  let strainMode = 'ECO'; // 'ECO' (1Hz) | 'LIVE' (3Hz) | 'PAUSED'
  let renderPending = false;
  let lastDrawAt = 0;
  let lastDataFingerprint = '';
  const roomSeriesCache = new Map(); // roomId -> { signature, canvasRef }

  function getAuthHeaders() {
    const h = {};
    try {
      const t = localStorage.getItem('delta_auth_token');
      if (t) h['Authorization'] = `Bearer ${t}`;
    } catch (_) {}
    return h;
  }

  function statusPalette(status) {
    const st = String(status || '').toUpperCase();
    if (st === 'CRITICAL' || st === 'ROOM_FULL') {
      return { line: '#ef4444', fillTop: 'rgba(239,68,68,0.42)', badgeBg: '#fee2e2', badgeText: '#991b1b', pill: 'CRITICAL' };
    }
    if (st === 'ELEVATED' || st === 'NEAR_CAPACITY') {
      return { line: '#f59e0b', fillTop: 'rgba(245,158,11,0.38)', badgeBg: '#fef3c7', badgeText: '#92400e', pill: 'ELEVATED' };
    }
    return { line: '#10b981', fillTop: 'rgba(16,185,129,0.34)', badgeBg: '#d1fae5', badgeText: '#065f46', pill: 'OPTIMAL' };
  }

  function drawSparklineCanvas(canvas, points, status) {
    if (!canvas || !canvas.getContext) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle dark grid background
    ctx.fillStyle = '#071121';
    ctx.fillRect(0, 0, w, h);

    // 60% and 85% safety threshold lines
    const y85 = h - (0.85 * (h - 14)) - 7;
    const y60 = h - (0.60 * (h - 14)) - 7;
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.45)';
    ctx.beginPath();
    ctx.moveTo(0, y85);
    ctx.lineTo(w, y85);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, y60);
    ctx.lineTo(w, y60);
    ctx.stroke();
    ctx.restore();

    const safePts = (Array.isArray(points) && points.length > 0) ? points : [{ pct: 0 }];
    const pts = safePts.length === 1 ? [safePts[0], safePts[0]] : safePts;
    const pal = statusPalette(status);
    const padY = 7;
    const drawH = h - padY * 2;
    const stepX = w / Math.max(1, pts.length - 1);

    // Area fill
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, pal.fillTop);
    grad.addColorStop(1, 'rgba(7, 17, 33, 0.05)');

    ctx.beginPath();
    pts.forEach((p, idx) => {
      const px = idx * stepX;
      const py = h - padY - (Math.min(100, Math.max(0, Number(p.pct) || 0)) / 100) * drawH;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Crisp stroke curve
    ctx.beginPath();
    pts.forEach((p, idx) => {
      const px = idx * stepX;
      const py = h - padY - (Math.min(100, Math.max(0, Number(p.pct) || 0)) / 100) * drawH;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Latest point dot
    const last = pts[pts.length - 1];
    const lx = (pts.length - 1) * stepX;
    const ly = h - padY - (Math.min(100, Math.max(0, Number(last.pct) || 0)) / 100) * drawH;
    ctx.beginPath();
    ctx.arc(lx - 2, ly, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  function renderDensityMatrix(matrix) {
    if (!matrix || !Array.isArray(matrix.rooms)) return;
    if (document.hidden || strainMode === 'PAUSED') return;

    const minIntervalMs = strainMode === 'LIVE' ? 320 : 950;
    const now = performance.now();
    if ((now - lastDrawAt) < minIntervalMs) {
      if (!renderPending) {
        renderPending = true;
        setTimeout(() => {
          renderPending = false;
          if (activeMatrix) renderDensityMatrix(activeMatrix);
        }, minIntervalMs);
      }
      return;
    }

    const t0 = performance.now();
    lastDrawAt = t0;
    activeMatrix = matrix;

    const venueFiltersEl = document.getElementById('density-venue-filter-bar');
    const heatmapBarEl = document.getElementById('density-venue-heatmap-map');
    const cardsGridEl = document.getElementById('density-charts-grid');
    const perfBadgeEl = document.getElementById('density-strain-telemetry');
    if (!cardsGridEl) return;

    // 1. Update Venue Filter Pills
    if (venueFiltersEl && Array.isArray(matrix.venues)) {
      const btnHtml = [
        `<button type="button" class="btn btn-sm ${selectedVenueId === 'ALL' ? 'btn-blue' : 'btn-white'}" data-venue-filter="ALL" style="font-size:0.72rem; font-weight:800; padding:4px 10px;">ALL VENUES (${matrix.summary?.roomsCount || matrix.rooms.length})</button>`,
        ...matrix.venues.map(v => `<button type="button" class="btn btn-sm ${selectedVenueId === v.id ? 'btn-blue' : 'btn-white'}" data-venue-filter="${v.id}" style="font-size:0.72rem; font-weight:800; padding:4px 10px;">${v.name} (${v.occupiedPercent}%)</button>`)
      ].join('');
      if (venueFiltersEl.dataset.prevHtml !== btnHtml) {
        venueFiltersEl.innerHTML = btnHtml;
        venueFiltersEl.dataset.prevHtml = btnHtml;
      }
    }

    const filteredRooms = selectedVenueId === 'ALL'
      ? matrix.rooms
      : matrix.rooms.filter(r => r.venueId === selectedVenueId);

    // 2. Render Top Proportional Venue Density Allocation Map
    if (heatmapBarEl) {
      const blocksHtml = filteredRooms.map(r => {
        const pal = statusPalette(r.status);
        const flexGrow = Math.max(1, Math.round(Math.sqrt(r.capacity || 100)));
        return `
          <div class="density-heat-block" data-focus-room="${r.id}" style="flex:${flexGrow} 1 155px; min-width:140px; max-width:100%; box-sizing:border-box; background:${pal.badgeBg}; border:2px solid #000; border-radius:7px; padding:6px 10px; cursor:pointer;" title="Click to highlight ${r.name} on Floorplan">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:4px;">
              <span style="font-size:0.68rem; font-weight:900; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${r.name}</span>
              <span style="font-family:var(--font-mono); font-size:0.7rem; font-weight:900; color:${pal.badgeText};">${r.occupiedPercent}%</span>
            </div>
            <div style="height:5px; background:rgba(0,0,0,0.12); border-radius:3px; margin-top:4px; overflow:hidden;">
              <div style="width:${Math.min(100, r.occupiedPercent)}%; height:100%; background:${pal.line};"></div>
            </div>
            <div style="font-family:var(--font-mono); font-size:0.62rem; font-weight:700; color:#334155; margin-top:3px;">${r.occupancy}/${r.capacity} pax • ${r.paxPerSqm} p/m²</div>
          </div>
        `;
      }).join('');
      if (heatmapBarEl.dataset.prevHtml !== blocksHtml) {
        heatmapBarEl.innerHTML = blocksHtml || '<div style="font-size:0.78rem; color:#64748b;">No rooms assigned in selected venue.</div>';
        heatmapBarEl.dataset.prevHtml = blocksHtml;
      }
    }

    // 3. Render/Patch Individual Screen Sparkline Cards
    const structureSig = filteredRooms.map(r => r.id).join('|');
    if (cardsGridEl.dataset.structureSig !== structureSig) {
      roomSeriesCache.clear();
      cardsGridEl.innerHTML = filteredRooms.map(r => `
        <div class="density-screen-card" data-screen-room="${r.id}" style="background:#0f172a; color:#f8fafc; border:2px solid #000; border-radius:10px; padding:10px; box-shadow:3px 3px 0px #000; display:flex; flex-direction:column; gap:6px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px;">
            <div>
              <div style="font-family:var(--font-mono); font-size:0.64rem; font-weight:800; color:#38bdf8;">${r.venueName}</div>
              <div style="font-size:0.86rem; font-weight:900; color:#ffffff; line-height:1.2;">${r.name}</div>
            </div>
            <span class="ds-status-pill" style="font-family:var(--font-mono); font-size:0.65rem; font-weight:900; padding:2px 6px; border-radius:5px; border:1px solid #000;">OPTIMAL</span>
          </div>
          <canvas class="ds-spark-canvas" width="280" height="82" style="width:100%; height:82px; border-radius:6px; border:1.5px solid #1e293b; display:block;"></canvas>
          <div style="display:flex; justify-content:space-between; align-items:center; font-family:var(--font-mono); font-size:0.7rem;">
            <span class="ds-occ-text" style="font-weight:800; color:#e2e8f0;">0 / 250</span>
            <span class="ds-trend-text" style="font-weight:800; color:#94a3b8;">→ STABLE</span>
            <button type="button" class="btn btn-sm btn-yellow ds-focus-btn" data-focus-room="${r.id}" style="font-size:0.65rem; padding:2px 7px; font-weight:800;">🎯 Focus</button>
          </div>
        </div>
      `).join('');
      cardsGridEl.dataset.structureSig = structureSig;
    }

    filteredRooms.forEach((r) => {
      const card = cardsGridEl.querySelector(`.density-screen-card[data-screen-room="${r.id}"]`);
      if (!card) return;
      const pts = (r.history || []).slice(-MAX_SPARK_POINTS);
      const sig = `${r.occupancy}|${r.capacity}|${r.occupiedPercent}|${r.status}|${pts.length}|${pts[pts.length - 1]?.occ || 0}`;
      const cached = roomSeriesCache.get(r.id);
      if (cached && cached.sig === sig) return;

      const pal = statusPalette(r.status);
      const pill = card.querySelector('.ds-status-pill');
      if (pill) {
        pill.textContent = `${r.occupiedPercent}% ${pal.pill}`;
        pill.style.background = pal.badgeBg;
        pill.style.color = pal.badgeText;
      }
      const occEl = card.querySelector('.ds-occ-text');
      if (occEl) {
        occEl.textContent = `${r.occupancy}/${r.capacity} • ${r.paxPerSqm} p/m²`;
      }
      const trendEl = card.querySelector('.ds-trend-text');
      if (trendEl) {
        const sign = r.trendDelta > 0 ? `+${r.trendDelta}` : `${r.trendDelta || 0}`;
        trendEl.textContent = r.trend === 'RISING' ? `↗ ${sign}` : (r.trend === 'FALLING' ? `↘ ${sign}` : '→ STABLE');
        trendEl.style.color = r.trend === 'RISING' ? '#fbbf24' : (r.trend === 'FALLING' ? '#34d399' : '#94a3b8');
      }
      const canvas = card.querySelector('.ds-spark-canvas');
      drawSparklineCanvas(canvas, pts, r.status);
      roomSeriesCache.set(r.id, { sig });
    });

    const elapsedMs = (performance.now() - t0).toFixed(2);
    if (perfBadgeEl) {
      perfBadgeEl.textContent = `🍃 ${strainMode} (${elapsedMs}ms CPU) • 0 Extra Video Streams • ${filteredRooms.length} Screens Active`;
    }
  }

  async function syncDensityMatrix() {
    if (document.hidden || strainMode === 'PAUSED') return;
    try {
      const res = await fetch('/api/spatial/density-matrix', {
        credentials: 'same-origin',
        headers: getAuthHeaders(),
        cache: 'no-store'
      });
      if (!res.ok) return;
      const d = await res.json();
      if (d?.success && d.matrix) {
        renderDensityMatrix(d.matrix);
      }
    } catch (_) {}
  }

  function initMultiVenueMonitor() {
    const wall = document.getElementById('card-multi-venue-density-wall');
    if (!wall) return;

    wall.addEventListener('click', (e) => {
      const filterBtn = e.target.closest('[data-venue-filter]');
      if (filterBtn) {
        selectedVenueId = filterBtn.getAttribute('data-venue-filter') || 'ALL';
        roomSeriesCache.clear();
        lastDrawAt = 0;
        if (activeMatrix) renderDensityMatrix(activeMatrix);
        return;
      }

      const focusBtn = e.target.closest('[data-focus-room]');
      if (focusBtn) {
        const roomId = focusBtn.getAttribute('data-focus-room');
        if (roomId && window.DeltaUnifiedFloorplan) {
          const fpWrap = document.getElementById('index-unified-floorplan-mount');
          if (fpWrap) fpWrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const selTo = document.getElementById('fp-route-to');
          if (selTo && Array.from(selTo.options).some(o => o.value === roomId)) {
            selTo.value = roomId;
            document.getElementById('btn-fp-find-route')?.click();
          }
        } else if (roomId) {
          const spatialCard = document.getElementById('card-spatial-builder');
          if (spatialCard) spatialCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const hallSel = document.getElementById('spatial-target-hall-select');
          if (hallSel && Array.from(hallSel.options).some(o => o.value === roomId)) {
            hallSel.value = roomId;
            hallSel.dispatchEvent(new Event('change'));
          }
        }
      }
    });

    document.getElementById('density-strain-select')?.addEventListener('change', (e) => {
      strainMode = e.target.value || 'ECO';
      lastDrawAt = 0;
      if (strainMode !== 'PAUSED') syncDensityMatrix();
      else {
        const perfBadgeEl = document.getElementById('density-strain-telemetry');
        if (perfBadgeEl) perfBadgeEl.textContent = '⏸️ PAUSED (0% CPU)';
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && strainMode !== 'PAUSED') {
        syncDensityMatrix();
      }
    });

    syncDensityMatrix();
    setInterval(() => {
      if (!document.hidden && strainMode !== 'PAUSED') {
        syncDensityMatrix();
      }
    }, 3000);
  }

  window.addEventListener('DOMContentLoaded', initMultiVenueMonitor);

  window.DeltaMultiVenueMonitor = {
    applyMatrixPayload: renderDensityMatrix,
    syncFromServer: syncDensityMatrix,
    getStrainMode: () => strainMode
  };
})();
