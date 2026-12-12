/**
 * DELTA ENGINE — Unified Canonical Multi-Venue Floorplan Renderer (100% Offline Ready)
 *
 * Renders the EXACT same 1000 x 620 coordinate topology, venue envelopes, rooms,
 * doorway arcs, camera FOV cones, and corroborated walking paths identically across
 * index.html, admin.html, app.html, signage.html, and volunteer.html.
 *
 * Uses layoutHash incremental diffing so occupancy/door updates patch in O(1)
 * without rebuilding SVG nodes or causing layout thrash.
 */

(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CACHE_KEY = 'delta_cached_canonical_floorplan_v1';

  function el(tag, attrs = {}, parent = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function statusColors(status, isDark) {
    switch (String(status || '').toUpperCase()) {
      case 'CRITICAL':
      case 'ROOM_FULL':
        return {
          fill: isDark ? 'rgba(239, 68, 68, 0.24)' : '#fee2e2',
          stroke: '#ef4444',
          bar: '#ef4444',
          text: isDark ? '#fca5a5' : '#991b1b'
        };
      case 'ELEVATED':
      case 'NEAR_CAPACITY':
        return {
          fill: isDark ? 'rgba(245, 158, 11, 0.22)' : '#fef3c7',
          stroke: '#f59e0b',
          bar: '#f59e0b',
          text: isDark ? '#fde68a' : '#92400e'
        };
      default:
        return {
          fill: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ecfdf5',
          stroke: isDark ? '#34d399' : '#059669',
          bar: '#10b981',
          text: isDark ? '#6ee7b7' : '#065f46'
        };
    }
  }

  function corridorColor(c, isHighlighted) {
    if (isHighlighted) return '#facc15';
    if (c.congestionLevel === 'CONGESTED') return '#ef4444';
    if (c.corroborationStatus === 'CORROBORATED') return '#10b981';
    if (c.corroborationStatus === 'CAMERA_OBSERVED') return '#38bdf8';
    return '#f59e0b';
  }

  class UnifiedFloorplanRenderer {
    constructor(container, opts = {}) {
      this.container = typeof container === 'string' ? document.querySelector(container) : container;
      this.opts = {
        theme: opts.theme || 'blueprint', // 'blueprint' (dark CAD) | 'kiosk' (high-contrast paper)
        compact: Boolean(opts.compact),
        showLegend: opts.showLegend !== false,
        showCameras: opts.showCameras !== false,
        highlightRoomId: opts.highlightRoomId || null,
        onSelectRoom: typeof opts.onSelectRoom === 'function' ? opts.onSelectRoom : null,
        onSelectCorridor: typeof opts.onSelectCorridor === 'function' ? opts.onSelectCorridor : null
      };
      this.lastLayoutHash = null;
      this.floorplan = null;
      this.svg = null;
      this.layers = {};
      this.roomDomMap = new Map();
      this.selectedRouteRoomIds = new Set();
      this.selectedRouteCorridorIds = new Set();

      if (this.container) {
        this.buildShell();
      }
    }

    buildShell() {
      const isDark = this.opts.theme === 'blueprint';
      this.container.innerHTML = '';

      const wrap = document.createElement('div');
      wrap.className = 'delta-unified-fp-wrap';
      wrap.style.cssText = `
        position: relative;
        width: 100%;
        border: 2.5px solid #000;
        border-radius: 10px;
        overflow: hidden;
        background: ${isDark ? '#061224' : '#f8fafc'};
        box-shadow: 3px 3px 0px #000;
      `;

      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('viewBox', '0 0 1000 620');
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.style.cssText = `width:100%; height:auto; display:block; max-height:${this.opts.compact ? '290px' : '520px'};`;

      // Definitions (grid pattern, arrowhead, camera FOV radial clip)
      const defs = el('defs', {}, svg);
      const gridPat = el('pattern', { id: `fp-grid-${Math.random().toString(36).slice(2, 7)}`, width: '25', height: '25', patternUnits: 'userSpaceOnUse' }, defs);
      el('path', {
        d: 'M 25 0 L 0 0 0 25',
        fill: 'none',
        stroke: isDark ? 'rgba(56, 189, 248, 0.11)' : 'rgba(15, 23, 42, 0.07)',
        'stroke-width': '1'
      }, gridPat);
      this._gridId = gridPat.getAttribute('id');

      el('rect', { width: '1000', height: '620', fill: `url(#${this._gridId})` }, svg);

      this.layers = {
        venues: el('g', { class: 'fp-layer-venues' }, svg),
        corridors: el('g', { class: 'fp-layer-corridors' }, svg),
        rooms: el('g', { class: 'fp-layer-rooms' }, svg),
        doorsAndCameras: el('g', { class: 'fp-layer-sensors' }, svg),
        overlay: el('g', { class: 'fp-layer-overlay' }, svg)
      };

      wrap.appendChild(svg);

      if (this.opts.showLegend) {
        const legend = document.createElement('div');
        legend.className = 'fp-legend-strip';
        legend.style.cssText = `
          display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
          gap: 8px; padding: 7px 12px; font-family: 'JetBrains Mono', monospace; font-size: 11px;
          font-weight: 700; border-top: 2px solid #000;
          background: ${isDark ? '#0b1b36' : '#ffffff'};
          color: ${isDark ? '#cbd5e1' : '#0f172a'};
        `;
        legend.innerHTML = `
          <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
            <span><span style="display:inline-block;width:10px;height:10px;background:#10b981;border:1px solid #000;border-radius:2px;"></span> Optimal / Corroborated Path</span>
            <span><span style="display:inline-block;width:10px;height:10px;background:#38bdf8;border:1px solid #000;border-radius:2px;"></span> Camera-Observed Path</span>
            <span><span style="display:inline-block;width:10px;height:10px;background:#f59e0b;border:1px solid #000;border-radius:2px;"></span> Manual / Elevated</span>
            <span><span style="display:inline-block;width:10px;height:10px;background:#ef4444;border:1px solid #000;border-radius:2px;"></span> Surge / Congestion</span>
          </div>
          <div class="fp-meta-counter" style="opacity:0.9;">Identical Multi-Venue Floorplan • Offline Ready</div>
        `;
        wrap.appendChild(legend);
        this.legendMeta = legend.querySelector('.fp-meta-counter');
      }

      this.svg = svg;
      this.wrap = wrap;
      this.container.appendChild(wrap);
    }

    setHighlightRoom(roomId) {
      this.opts.highlightRoomId = roomId;
      if (this.floorplan) {
        this.lastLayoutHash = null; // trigger highlight ring refresh
        this.render(this.floorplan);
      }
    }

    render(floorplan) {
      if (!this.container || !floorplan || !Array.isArray(floorplan.rooms)) return;
      if (!this.svg) this.buildShell();
      this.floorplan = floorplan;

      const routeKey = floorplan.activeRoute?.reachable
        ? `${floorplan.activeRoute.fromId}->${floorplan.activeRoute.toId}:${floorplan.activeRoute.corridorIds.join(',')}`
        : 'none';
      const compositeHash = `${floorplan.layoutHash || '0'}:${routeKey}:${this.opts.highlightRoomId || ''}`;

      this.selectedRouteRoomIds = new Set(floorplan.activeRoute?.pathRooms || []);
      this.selectedRouteCorridorIds = new Set(floorplan.activeRoute?.corridorIds || []);

      if (compositeHash !== this.lastLayoutHash) {
        this.rebuildGeometry(floorplan);
        this.lastLayoutHash = compositeHash;
      } else {
        this.patchOccupancy(floorplan);
      }

      if (this.legendMeta && floorplan.summary) {
        const s = floorplan.summary;
        const offlineNote = floorplan.isPublicView ? 'Public View' : `${s.camerasCount || 0} Cams`;
        this.legendMeta.textContent = `${s.venuesCount} Venues • ${s.roomsCount} Rooms • ${s.corridorsCount} Paths (${s.corroboratedCount} Corroborated) • ${offlineNote}`;
      }
    }

    rebuildGeometry(fp) {
      const isDark = this.opts.theme === 'blueprint';
      Object.values(this.layers).forEach(l => { l.innerHTML = ''; });
      this.roomDomMap.clear();

      // 1. Venue Cluster Envelopes
      (fp.venues || []).forEach((v) => {
        const vg = el('g', { class: 'fp-venue-node', 'data-venue-id': v.id }, this.layers.venues);
        el('rect', {
          x: v.x, y: v.y, width: v.width, height: v.height, rx: 12,
          fill: isDark ? 'rgba(15, 23, 42, 0.55)' : 'rgba(241, 245, 249, 0.85)',
          stroke: v.color || '#38bdf8',
          'stroke-width': 2,
          'stroke-dasharray': '7,4'
        }, vg);

        // Venue badge header bar
        el('rect', {
          x: v.x + 12, y: v.y - 12, width: Math.min(v.width - 24, Math.max(180, v.name.length * 8.2 + 78)), height: 22, rx: 6,
          fill: v.color || '#2563eb', stroke: '#000', 'stroke-width': 1.5
        }, vg);
        const vLbl = el('text', {
          x: v.x + 22, y: v.y + 3,
          fill: '#ffffff',
          'font-family': "'JetBrains Mono', monospace",
          'font-size': '10.5',
          'font-weight': '800'
        }, vg);
        vLbl.textContent = `${v.name} (${v.roomCount} Rooms • ${v.totalCapacity} Pax)`;
      });

      // 2. Corridors & Connecting Paths
      (fp.corridors || []).forEach((c) => {
        if (!Array.isArray(c.waypoints) || c.waypoints.length < 2) return;
        const ptsStr = c.waypoints.map(p => `${p[0]},${p[1]}`).join(' ');
        const isHighlighted = this.selectedRouteCorridorIds.has(c.id);
        const strokeCol = corridorColor(c, isHighlighted);

        const cg = el('g', { class: 'fp-corridor-node', 'data-corridor-id': c.id, style: 'cursor:pointer;' }, this.layers.corridors);

        // Corridor physical slab
        el('polyline', {
          points: ptsStr, fill: 'none',
          stroke: isDark ? 'rgba(148, 163, 184, 0.22)' : 'rgba(100, 116, 139, 0.25)',
          'stroke-width': c.isCrossVenue ? 13 : 10,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round'
        }, cg);

        // Active / corroboration line
        const lineAttrs = {
          points: ptsStr, fill: 'none',
          stroke: strokeCol,
          'stroke-width': isHighlighted ? 4.5 : (c.isCrossVenue ? 3.2 : 2.5),
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round'
        };
        if (c.corroborationStatus === 'SUGGESTED' || isHighlighted) {
          lineAttrs['stroke-dasharray'] = isHighlighted ? '8,5' : '5,4';
        }
        el('polyline', lineAttrs, cg);

        // Label midpoint
        const midIdx = Math.floor(c.waypoints.length / 2);
        const p1 = c.waypoints[Math.max(0, midIdx - 1)];
        const p2 = c.waypoints[Math.min(c.waypoints.length - 1, midIdx)];
        const mx = Math.round((p1[0] + p2[0]) / 2);
        const my = Math.round((p1[1] + p2[1]) / 2);

        if (!this.opts.compact || c.isCrossVenue || isHighlighted) {
          const pillW = c.isCrossVenue ? 96 : 64;
          el('rect', {
            x: mx - pillW / 2, y: my - 9, width: pillW, height: 17, rx: 4,
            fill: isHighlighted ? '#fef08a' : (isDark ? '#0f172a' : '#ffffff'),
            stroke: strokeCol, 'stroke-width': 1.2
          }, cg);
          const lbl = el('text', {
            x: mx, y: my + 3, 'text-anchor': 'middle',
            fill: isHighlighted ? '#000000' : (isDark ? '#f8fafc' : '#0f172a'),
            'font-family': "'JetBrains Mono', monospace",
            'font-size': '8.5', 'font-weight': '800'
          }, cg);
          const tag = c.corroborationStatus === 'CAMERA_OBSERVED' ? 'CAM' : (c.corroborationStatus === 'CORROBORATED' ? 'OK' : 'MAN');
          lbl.textContent = `${c.distanceMeters}m•${c.transitTimeSeconds}s ${tag}`;
        }

        cg.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.opts.onSelectCorridor) this.opts.onSelectCorridor(c);
        });
      });

      // 3. Rooms / Chambers
      (fp.rooms || []).forEach((r) => {
        const pal = statusColors(r.status, isDark);
        const isFocused = this.opts.highlightRoomId === r.id || this.selectedRouteRoomIds.has(r.id);

        const rg = el('g', {
          class: 'fp-room-node map-room',
          'data-room-id': r.id,
          style: 'cursor:pointer;'
        }, this.layers.rooms);

        const bgRect = el('rect', {
          x: r.x, y: r.y, width: r.width, height: r.height, rx: 8,
          fill: pal.fill,
          stroke: isFocused ? '#facc15' : pal.stroke,
          'stroke-width': isFocused ? 3.5 : 2
        }, rg);

        // Room title
        const titleText = el('text', {
          x: r.x + 10, y: r.y + 18,
          fill: isDark ? '#f8fafc' : '#0f172a',
          'font-family': "'Inter', sans-serif",
          'font-size': r.width < 130 ? '10.5' : '12',
          'font-weight': '800'
        }, rg);
        const maxChars = Math.max(10, Math.floor((r.width - 20) / 6.8));
        titleText.textContent = r.name.length > maxChars ? `${r.name.slice(0, maxChars - 1)}…` : r.name;

        // Zone & Capacity sublabel
        const subText = el('text', {
          x: r.x + 10, y: r.y + 33,
          fill: isDark ? '#94a3b8' : '#475569',
          'font-family': "'JetBrains Mono', monospace",
          'font-size': '9.5', 'font-weight': '700'
        }, rg);
        subText.textContent = `${r.zoneType || 'HALL'} • CAP ${r.capacity}`;

        // Occupancy readout
        const occText = el('text', {
          x: r.x + 10, y: r.y + r.height - 20,
          fill: pal.text,
          'font-family': "'JetBrains Mono', monospace",
          'font-size': '10.5', 'font-weight': '800'
        }, rg);
        occText.textContent = `${r.occupancy}/${r.capacity} (${r.occupiedPercent}%)`;

        // Occupancy bar track & fill
        const trackW = Math.max(30, r.width - 20);
        el('rect', {
          x: r.x + 10, y: r.y + r.height - 13, width: trackW, height: 6, rx: 3,
          fill: isDark ? 'rgba(255,255,255,0.12)' : '#e2e8f0'
        }, rg);
        const barFill = el('rect', {
          x: r.x + 10, y: r.y + r.height - 13,
          width: Math.round((trackW * Math.min(100, r.occupiedPercent || 0)) / 100),
          height: 6, rx: 3, fill: pal.bar
        }, rg);

        // Door portals on room walls
        (r.doors || []).forEach((d) => {
          el('circle', {
            cx: d.x, cy: d.y, r: 4,
            fill: '#facc15', stroke: '#000', 'stroke-width': 1.2
          }, this.layers.doorsAndCameras);
        });

        // "YOU ARE HERE" badge on highlighted room (Signage / Volunteer)
        if (this.opts.highlightRoomId === r.id) {
          el('rect', {
            x: r.x + r.width - 70, y: r.y - 9, width: 66, height: 16, rx: 4,
            fill: '#facc15', stroke: '#000', 'stroke-width': 1.4
          }, rg);
          const hereTxt = el('text', {
            x: r.x + r.width - 37, y: r.y + 2, 'text-anchor': 'middle',
            fill: '#000000', 'font-family': "'JetBrains Mono', monospace", 'font-size': '8.5', 'font-weight': '900'
          }, rg);
          hereTxt.textContent = 'YOU ARE HERE';
        }

        rg.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.opts.onSelectRoom) this.opts.onSelectRoom(r);
        });

        this.roomDomMap.set(r.id, { bgRect, occText, barFill, trackW, isFocused });
      });

      // 4. Connected Cameras with FOV cones (authenticated/staff views)
      if (this.opts.showCameras && Array.isArray(fp.cameras)) {
        fp.cameras.forEach((cam) => {
          const rad = (Number(cam.fovAngleDeg || 270) * Math.PI) / 180;
          const len = 24;
          const spread = 0.45;
          const x1 = cam.x + Math.cos(rad - spread) * len;
          const y1 = cam.y + Math.sin(rad - spread) * len;
          const x2 = cam.x + Math.cos(rad + spread) * len;
          const y2 = cam.y + Math.sin(rad + spread) * len;
          const isStreaming = cam.status === 'STREAMING' || cam.status === 'ONLINE';

          const cg = el('g', { class: 'fp-camera-node', 'data-camera-id': cam.id }, this.layers.doorsAndCameras);
          el('polygon', {
            points: `${cam.x},${cam.y} ${Math.round(x1)},${Math.round(y1)} ${Math.round(x2)},${Math.round(y2)}`,
            fill: isStreaming ? 'rgba(56, 189, 248, 0.28)' : 'rgba(148, 163, 184, 0.16)'
          }, cg);
          el('circle', {
            cx: cam.x, cy: cam.y, r: 5.5,
            fill: isStreaming ? '#22c55e' : '#64748b',
            stroke: '#000', 'stroke-width': 1.3
          }, cg);
        });
      }

      // 5. External Entry / Exit Gates
      (fp.gates || []).forEach((g) => {
        const isEntry = String(g.direction || '').toUpperCase() !== 'OUT';
        el('rect', {
          x: g.x - 5, y: g.y - 5, width: 10, height: 10, rx: 2,
          fill: isEntry ? '#22c55e' : '#f97316', stroke: '#000', 'stroke-width': 1.2
        }, this.layers.doorsAndCameras);
      });
    }

    patchOccupancy(fp) {
      const isDark = this.opts.theme === 'blueprint';
      (fp.rooms || []).forEach((r) => {
        const refs = this.roomDomMap.get(r.id);
        if (!refs) return;
        const pal = statusColors(r.status, isDark);
        refs.bgRect.setAttribute('fill', pal.fill);
        if (!refs.isFocused) refs.bgRect.setAttribute('stroke', pal.stroke);
        refs.occText.setAttribute('fill', pal.text);
        refs.occText.textContent = `${r.occupancy}/${r.capacity} (${r.occupiedPercent}%)`;
        refs.barFill.setAttribute('fill', pal.bar);
        refs.barFill.setAttribute('width', String(Math.round((refs.trackW * Math.min(100, r.occupiedPercent || 0)) / 100)));
      });
    }
  }

  // Global singleton registry keeping ALL mounted floorplans synchronized offline & online
  const instances = new Set();
  let latestFloorplan = null;
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) latestFloorplan = JSON.parse(cached);
  } catch (_) {}

  const Registry = {
    mount(containerOrSelector, opts = {}) {
      const target = typeof containerOrSelector === 'string'
        ? document.querySelector(containerOrSelector)
        : containerOrSelector;
      if (!target) return null;
      const renderer = new UnifiedFloorplanRenderer(target, opts);
      instances.add(renderer);
      if (latestFloorplan) renderer.render(latestFloorplan);
      return renderer;
    },
    unmount(renderer) {
      instances.delete(renderer);
    },
    getLatestFloorplan() {
      return latestFloorplan;
    },
    applyFloorplanPayload(fp) {
      if (!fp || !Array.isArray(fp.rooms)) return;
      latestFloorplan = fp;
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(fp)); } catch (_) {}
      instances.forEach(inst => inst.render(fp));
    },
    async syncFromServer(fromId = null, toId = null) {
      try {
        const qs = (fromId && toId) ? `?from=${encodeURIComponent(fromId)}&to=${encodeURIComponent(toId)}` : '';
        const token = (() => { try { return localStorage.getItem('delta_auth_token'); } catch (_) { return null; } })();
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch(`/api/spatial/floorplan${qs}`, { credentials: 'same-origin', headers, cache: 'no-store' });
        if (!res.ok) return null;
        const data = await res.json();
        if (data?.success && data.floorplan) {
          Registry.applyFloorplanPayload(data.floorplan);
          return data.floorplan;
        }
      } catch (_) {
        if (latestFloorplan) instances.forEach(inst => inst.render(latestFloorplan));
      }
      return latestFloorplan;
    }
  };

  window.UnifiedFloorplanRenderer = UnifiedFloorplanRenderer;
  window.DeltaUnifiedFloorplan = Registry;
})();
