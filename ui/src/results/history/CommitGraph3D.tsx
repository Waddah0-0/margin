/**
 * Interactive 3D WebGL view for Commit Graph (Three.js, lazy-loaded only when opened).
 * Supports two 3D modes:
 * - "tree": chronological 3D commit ribbon (X = time, Y = branch lane, Z = chapter depth),
 *   with smooth Bezier branch curves, tag halos, raycast hover/click, and live Replay.
 * - "network": 3D file coupling & hotspot graph grouped by directory, linking files that
 *   frequently change together.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import styles from "./graph3d.module.css";
import { day, type Highlight, plural } from "./logic";
import type { Commit, HistoryData } from "./types";

type CameraPreset = "reset" | "top" | "side";
type SceneMode = "tree" | "network";

interface TooltipInfo {
  x: number;
  y: number;
  title: string;
  subtitle: string;
  meta: string;
  tone?: "red" | "blue";
}

interface NetworkNode {
  path: string;
  folder: string;
  touches: number;
  onePerson: boolean;
  pos: THREE.Vector3;
}

function isDarkTheme(): boolean {
  const root = document.documentElement;
  if (root.dataset.theme === "dark") return true;
  if (root.dataset.theme === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
}

function buildNetwork(data: HistoryData): {
  nodes: NetworkNode[];
  edges: { a: number; b: number; share: number; together: number }[];
} {
  const byPath = new Map<string, { touches: number; onePerson: boolean }>();
  const onePersonDirs = data.one_person_areas.map((a) => a.path);
  const isOnePerson = (p: string) => onePersonDirs.some((d) => p === d || p.startsWith(d));

  for (const h of data.hotspots) {
    byPath.set(h.path, { touches: h.touches, onePerson: isOnePerson(h.path) });
  }
  for (const c of data.couplings) {
    if (!byPath.has(c.a)) byPath.set(c.a, { touches: c.a_touches, onePerson: isOnePerson(c.a) });
    if (!byPath.has(c.b)) byPath.set(c.b, { touches: c.b_touches, onePerson: isOnePerson(c.b) });
  }
  if (byPath.size < 12) {
    for (const f of data.files.slice(0, 40)) {
      if (!byPath.has(f.path)) {
        byPath.set(f.path, { touches: f.touches, onePerson: isOnePerson(f.path) });
      }
    }
  }

  const entries = [...byPath.entries()].sort((a, b) => b[1].touches - a[1].touches).slice(0, 60);
  const folders = [...new Set(entries.map(([p]) => p.split("/")[0] || "."))];
  const folderAngle = new Map(folders.map((f, i) => [f, (i / Math.max(1, folders.length)) * Math.PI * 2]));

  const nodes: NetworkNode[] = entries.map(([path, info], idx) => {
    const folder = path.split("/")[0] || ".";
    const baseA = folderAngle.get(folder) ?? 0;
    const angle = baseA + ((idx % 7) - 3) * 0.22;
    const radius = 5 + (idx % 5) * 2.2;
    const y = (((idx * 37) % 11) - 5) * 0.9;
    return {
      path,
      folder,
      touches: info.touches,
      onePerson: info.onePerson,
      pos: new THREE.Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius),
    };
  });

  const idxByPath = new Map(nodes.map((n, i) => [n.path, i]));
  const edges: { a: number; b: number; share: number; together: number }[] = [];
  for (const c of data.couplings) {
    const a = idxByPath.get(c.a);
    const b = idxByPath.get(c.b);
    if (a !== undefined && b !== undefined && a !== b) {
      edges.push({ a, b, share: c.share, together: c.together });
    }
  }

  // Light deterministic relaxation so coupled files cluster together cleanly
  for (let step = 0; step < 30; step++) {
    for (const e of edges) {
      const na = nodes[e.a];
      const nb = nodes[e.b];
      if (!na || !nb) continue;
      const diff = nb.pos.clone().sub(na.pos);
      const dist = diff.length() || 0.01;
      const target = Math.max(2.5, 8 * (1 - e.share * 0.65));
      const pull = (dist - target) * 0.04;
      diff.normalize().multiplyScalar(pull);
      na.pos.add(diff);
      nb.pos.sub(diff);
    }
  }

  return { nodes, edges };
}

export function CommitGraph3D({
  data,
  upTo,
  selected,
  highlight,
  visibleRows,
  onSelectCommit,
  onPickFile,
}: {
  data: HistoryData;
  upTo: number;
  selected: string | null;
  highlight: Highlight | null;
  visibleRows: Set<number> | null;
  onSelectCommit: (commit: Commit) => void;
  onPickFile: (path: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<SceneMode>("tree");
  const [followHead, setFollowHead] = useState(true);
  const setCamera = useRef<((preset: CameraPreset) => void) | null>(null);
  const invalidate = useRef<(() => void) | null>(null);
  const [tooltip, setTooltip] = useState<TooltipInfo | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const hasNetwork = data.hotspots.length > 0 || data.couplings.length > 0 || data.files.length >= 2;
  const network = useMemo(() => buildNetwork(data), [data]);

  // Keep latest callbacks/props in refs so the animation loop stays buttery without rebuilding WebGL
  const stateRef = useRef({ upTo, selected, highlight, visibleRows, followHead, onSelectCommit, onPickFile });
  stateRef.current = { upTo, selected, highlight, visibleRows, followHead, onSelectCommit, onPickFile };

  // Schedule one frame when React changes the graph, even if the camera is idle.
  // biome-ignore lint/correctness/useExhaustiveDependencies: changes are read from stateRef in the renderer
  useEffect(() => invalidate.current?.(), [upTo, selected, highlight, visibleRows, followHead]);

  // Precompute 3D commit coordinates (oldest left -> newest right)
  const treeCoords = useMemo(() => {
    const n = data.commits.length;
    const midCh = Math.max(1, data.chapters.length) / 2;
    const spacing = n > 600 ? 0.9 : n > 200 ? 1.25 : 1.7;
    const halfSpan = ((n - 1) * spacing) / 2;
    return data.commits.map((c, row) => {
      const chrono = n - 1 - row;
      const x = chrono * spacing - halfSpan;
      const y = c.lane * 1.45;
      const z = (c.chapter - midCh) * 1.15 + Math.sin(c.lane * 1.6) * 0.55;
      return new THREE.Vector3(x, y, z);
    });
  }, [data]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglError("WebGL is unavailable in this environment. Switch to 2D Tree to explore commits.");
      return;
    }
    setWebglError(null);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 440);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.replaceChildren(renderer.domElement);

    const dark = isDarkTheme();
    const bgHex = dark ? 0x050506 : 0xfafaf9;
    const normalHex = dark ? 0xe4e4e7 : 0x18181b;
    const dimHex = dark ? 0x27272a : 0xd4d4d8;
    const edgeHex = dark ? 0x3f3f46 : 0xa1a1aa;
    const redHex = 0xe5484d;
    const blueHex = 0x3b82f6;
    const gridMain = dark ? 0x18181b : 0xe4e4e7;
    const gridSub = dark ? 0x111113 : 0xf0f0ee;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, mode === "tree" ? 0.0045 : 0.012);

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 2000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxDistance = 600;
    controls.minDistance = 4;

    // Crisp studio lighting
    scene.add(new THREE.AmbientLight(0xffffff, dark ? 0.72 : 0.85));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.9);
    keyLight.position.set(40, 70, 50);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(blueHex, 0.35);
    rimLight.position.set(-40, 20, -40);
    scene.add(rimLight);

    // Subtle ground grid
    const gridSize = mode === "tree" ? Math.max(80, data.commits.length * 1.4) : 50;
    const grid = new THREE.GridHelper(gridSize, Math.min(80, Math.round(gridSize / 4)), gridMain, gridSub);
    grid.position.y = mode === "tree" ? -2.2 : -9;
    scene.add(grid);

    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    const sphereGeo = new THREE.SphereGeometry(1, 18, 14);
    const nodeMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.15 });

    let instanced: THREE.InstancedMesh;
    let edgeLines: THREE.LineSegments | null = null;
    const edgeCommitRows: number[] = [];
    let haloRing: THREE.Mesh | null = null;
    const disposables: { dispose: () => void }[] = [sphereGeo, nodeMat, grid];
    const tagRings = new Map<number, THREE.Mesh>();

    if (mode === "tree") {
      const count = data.commits.length;
      instanced = new THREE.InstancedMesh(sphereGeo, nodeMat, Math.max(1, count));
      instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(instanced);

      // Build smooth curved branch edges merged into one LineSegments draw call
      const rowByHash = new Map(data.commits.map((c, idx) => [c.hash, idx]));
      const segPositions: number[] = [];
      const segColors: number[] = [];
      const cNormal = new THREE.Color(edgeHex);
      const cFlag = new THREE.Color(redHex);
      const segmentsPerEdge = 10;

      data.commits.forEach((c, row) => {
        const start = treeCoords[row];
        if (!start) return;
        const flagged = c.notes.some((n) => n.flagged);
        const col = flagged ? cFlag : cNormal;
        for (const edge of c.edges) {
          const pRow = rowByHash.get(edge.to);
          if (pRow === undefined) continue;
          const end = treeCoords[pRow];
          if (!end) continue;
          const midX = (start.x + end.x) / 2;
          const laneY = edge.lane * 1.45;
          const curve = new THREE.CubicBezierCurve3(
            start,
            new THREE.Vector3(midX, laneY, start.z),
            new THREE.Vector3(midX, laneY, end.z),
            end,
          );
          const pts = curve.getPoints(segmentsPerEdge);
          for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i];
            const p1 = pts[i + 1];
            if (!p0 || !p1) continue;
            segPositions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
            segColors.push(col.r, col.g, col.b, col.r, col.g, col.b);
            edgeCommitRows.push(row);
          }
        }
      });

      if (segPositions.length > 0) {
        const lineGeo = new THREE.BufferGeometry();
        lineGeo.setAttribute("position", new THREE.Float32BufferAttribute(segPositions, 3));
        lineGeo.setAttribute("color", new THREE.Float32BufferAttribute(segColors, 3));
        const lineMat = new THREE.LineBasicMaterial({
          vertexColors: true,
          transparent: true,
          opacity: dark ? 0.68 : 0.72,
        });
        edgeLines = new THREE.LineSegments(lineGeo, lineMat);
        scene.add(edgeLines);
        disposables.push(lineGeo, lineMat);
      }

      // Release tag rings
      const tagRingGeo = new THREE.TorusGeometry(0.62, 0.055, 8, 24);
      const tagRingMat = new THREE.MeshBasicMaterial({ color: blueHex });
      disposables.push(tagRingGeo, tagRingMat);
      data.commits.forEach((c, row) => {
        if (!c.tags.length) return;
        const pos = treeCoords[row];
        if (!pos) return;
        const ring = new THREE.Mesh(tagRingGeo, tagRingMat);
        ring.position.copy(pos);
        ring.rotation.x = Math.PI / 2;
        scene.add(ring);
        tagRings.set(row, ring);
      });

      // Selection / HEAD pulsing ring
      const selGeo = new THREE.TorusGeometry(0.82, 0.07, 10, 32);
      const selMat = new THREE.MeshBasicMaterial({ color: blueHex, transparent: true, opacity: 0.9 });
      haloRing = new THREE.Mesh(selGeo, selMat);
      haloRing.visible = false;
      scene.add(haloRing);
      disposables.push(selGeo, selMat);

      // Position camera nicely framing the newest section of the tree
      const newest = treeCoords[0] ?? new THREE.Vector3();
      const span = Math.min(48, Math.max(16, data.commits.length * 0.45));
      camera.position.set(newest.x - span * 0.35, Math.max(10, data.repo.lanes * 1.8), span * 0.95);
      controls.target.set(newest.x - span * 0.25, Math.max(0, data.repo.lanes * 0.4), newest.z);
      controls.update();
    } else {
      // 3D File Coupling & Hotspots Network
      const count = network.nodes.length;
      instanced = new THREE.InstancedMesh(sphereGeo, nodeMat, Math.max(1, count));
      scene.add(instanced);

      const maxTouch = Math.max(1, ...network.nodes.map((n) => n.touches));
      network.nodes.forEach((node, i) => {
        const radius = 0.35 + (node.touches / maxTouch) * 0.85;
        dummy.position.copy(node.pos);
        dummy.scale.setScalar(radius);
        dummy.updateMatrix();
        instanced.setMatrixAt(i, dummy.matrix);
        tmpColor.setHex(node.onePerson ? redHex : i < 5 ? blueHex : normalHex);
        instanced.setColorAt(i, tmpColor);
      });
      instanced.instanceMatrix.needsUpdate = true;
      if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;

      if (network.edges.length > 0) {
        const posArr: number[] = [];
        const colArr: number[] = [];
        const cEdge = new THREE.Color(blueHex);
        for (const e of network.edges) {
          const na = network.nodes[e.a];
          const nb = network.nodes[e.b];
          if (!na || !nb) continue;
          posArr.push(na.pos.x, na.pos.y, na.pos.z, nb.pos.x, nb.pos.y, nb.pos.z);
          colArr.push(cEdge.r, cEdge.g, cEdge.b, cEdge.r, cEdge.g, cEdge.b);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(posArr, 3));
        geo.setAttribute("color", new THREE.Float32BufferAttribute(colArr, 3));
        const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.48 });
        scene.add(new THREE.LineSegments(geo, mat));
        disposables.push(geo, mat);
      }

      camera.position.set(0, 12, 26);
      controls.target.set(0, 0, 0);
      controls.update();
    }

    // Raycaster for hover + click
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    let hoveredIdx: number | null = null;
    let pointerDownPos: { x: number; y: number } | null = null;

    const updatePointer = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      return { localX: e.clientX - rect.left, localY: e.clientY - rect.top };
    };

    const onPointerMove = (e: PointerEvent) => {
      const { localX, localY } = updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(instanced, false);
      const hitIdx = hits[0]?.instanceId ?? null;
      if (hoveredIdx !== hitIdx) invalidate.current?.();
      hoveredIdx = hitIdx;
      renderer.domElement.style.cursor = hitIdx !== null ? "pointer" : "grab";

      if (hitIdx === null) {
        setTooltip(null);
        return;
      }
      if (mode === "tree") {
        const c = data.commits[hitIdx];
        if (!c || hitIdx < stateRef.current.upTo) {
          setTooltip(null);
          return;
        }
        const flagged = c.notes.some((n) => n.flagged);
        setTooltip({
          x: localX,
          y: localY,
          title: `${c.short} · ${c.subject}`,
          subtitle: `${c.author} · ${day(c.date)} · ${plural(c.files_changed, "file")}`,
          meta: c.tags.length ? `Tags: ${c.tags.join(", ")}` : `Chapter ${c.chapter} · lane ${c.lane}`,
          tone: flagged ? "red" : stateRef.current.highlight?.rows.has(hitIdx) ? "blue" : undefined,
        });
      } else {
        const node = network.nodes[hitIdx];
        if (!node) return;
        const coupled = network.edges.filter((ed) => ed.a === hitIdx || ed.b === hitIdx).length;
        setTooltip({
          x: localX,
          y: localY,
          title: node.path,
          subtitle: `${plural(node.touches, "change")}${coupled ? ` · coupled with ${plural(coupled, "file")}` : ""}`,
          meta: node.onePerson ? "Single-person concentration area" : `Folder: ${node.folder}`,
          tone: node.onePerson ? "red" : "blue",
        });
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!pointerDownPos) return;
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      pointerDownPos = null;
      if (moved > 5) return; // was an orbit drag, not a click
      updatePointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(instanced, false);
      const hitIdx = hits[0]?.instanceId ?? null;
      if (hitIdx === null) return;
      if (mode === "tree") {
        const c = data.commits[hitIdx];
        if (c && hitIdx >= stateRef.current.upTo) stateRef.current.onSelectCommit(c);
      } else {
        const node = network.nodes[hitIdx];
        if (node) stateRef.current.onPickFile(node.path);
      }
    };

    const onPointerLeave = () => {
      if (hoveredIdx !== null) invalidate.current?.();
      hoveredIdx = null;
      setTooltip(null);
    };

    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointerleave", onPointerLeave);

    const resize = new ResizeObserver(() => {
      const w = Math.max(container.clientWidth, 1);
      const h = Math.max(container.clientHeight, 440);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestFrame();
    });
    resize.observe(container);

    // Animation loop: updates dynamic replay visibility, highlight colors, and smooth Follow HEAD
    let raf = 0;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let dirty = true;
    let selectedPos: THREE.Vector3 | null = null;
    const requestFrame = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    invalidate.current = () => {
      dirty = true;
      requestFrame();
    };
    controls.addEventListener("change", requestFrame);
    setCamera.current = (kind) => {
      if (mode === "network") {
        if (kind === "top") camera.position.set(0, 30, 0.1);
        else if (kind === "side") camera.position.set(28, 3, 0);
        else camera.position.set(0, 12, 26);
        controls.target.set(0, 0, 0);
        controls.update();
        return;
      }
      const focusRow = Math.min(data.commits.length - 1, Math.max(0, stateRef.current.upTo));
      const tip = treeCoords[focusRow] ?? new THREE.Vector3();
      const span = Math.min(48, Math.max(16, data.commits.length * 0.45));
      if (kind === "top") {
        camera.position.set(tip.x - span * 0.2, span * 1.15, tip.z + 0.1);
      } else if (kind === "side") {
        camera.position.set(tip.x - span * 0.25, Math.max(4, data.repo.lanes * 0.8), span * 1.1);
      } else {
        camera.position.set(tip.x - span * 0.35, Math.max(10, data.repo.lanes * 1.8), span * 0.95);
      }
      controls.target.set(tip.x - span * 0.2, Math.max(0, data.repo.lanes * 0.4), tip.z);
      controls.update();
    };

    const tick = (now: number) => {
      raf = 0;
      if (mode === "tree") {
        const { upTo: curUpTo, selected: curSel, highlight: curHi, visibleRows: curVis } = stateRef.current;
        const count = data.commits.length;
        // Orbiting and halo animation do not change per-commit matrices or colors.
        if (dirty) {
          dirty = false;
          selectedPos = null;
          for (const [row, ring] of tagRings) ring.visible = row >= curUpTo;

          for (let row = 0; row < count; row++) {
            const c = data.commits[row];
            const pos = treeCoords[row];
            if (!c || !pos) continue;
            const hiddenByReplay = row < curUpTo;
            if (hiddenByReplay) {
              dummy.position.set(0, -9999, 0);
              dummy.scale.setScalar(0.001);
              dummy.updateMatrix();
              instanced.setMatrixAt(row, dummy.matrix);
              continue;
            }
            const isSel = curSel === c.hash;
            const isLit = curHi ? curHi.rows.has(row) : false;
            const matchesFilter = curVis ? curVis.has(row) : true;
            const isFlagged = c.notes.some((n) => n.flagged);
            const isHov = hoveredIdx === row;

            const baseScale = 0.24 + Math.min(0.42, Math.log2(c.files_changed + 1) * 0.1);
            const scale = baseScale * (isSel ? 1.55 : isHov ? 1.35 : isLit ? 1.25 : matchesFilter ? 1 : 0.55);
            dummy.position.copy(pos);
            dummy.scale.setScalar(scale);
            dummy.updateMatrix();
            instanced.setMatrixAt(row, dummy.matrix);

            if (isSel || isLit) {
              tmpColor.setHex(blueHex);
              if (isSel) selectedPos = pos;
            } else if (!matchesFilter || (curHi && !isLit)) {
              tmpColor.setHex(dimHex);
            } else if (isFlagged) {
              tmpColor.setHex(redHex);
            } else {
              tmpColor.setHex(normalHex);
            }
            instanced.setColorAt(row, tmpColor);
          }
          instanced.instanceMatrix.needsUpdate = true;
          if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;

          // Replay edge slicing via drawRange
          if (edgeLines && edgeCommitRows.length > 0) {
            let firstVisibleSeg = 0;
            if (curUpTo > 0) {
              while (
                firstVisibleSeg < edgeCommitRows.length &&
                (edgeCommitRows[firstVisibleSeg] ?? 0) < curUpTo
              ) {
                firstVisibleSeg++;
              }
            }
            edgeLines.geometry.setDrawRange(
              firstVisibleSeg * 2,
              (edgeCommitRows.length - firstVisibleSeg) * 2,
            );
          }
        }

        // Smooth Follow HEAD when replaying
        if (stateRef.current.followHead && curUpTo > 0 && curUpTo < count) {
          const tip = treeCoords[curUpTo];
          if (tip && controls.target.distanceToSquared(tip) > 0.0001) {
            controls.target.lerp(tip, motion.matches ? 1 : 0.08);
            requestFrame();
          }
        }

        if (haloRing) {
          const beacon = selectedPos ?? (curUpTo > 0 ? (treeCoords[curUpTo] ?? null) : null);
          haloRing.visible = beacon !== null;
          if (beacon) {
            haloRing.position.copy(beacon);
            haloRing.rotation.z = motion.matches ? 0 : now * 0.0018;
            haloRing.rotation.x = Math.PI / 2 + (motion.matches ? 0 : Math.sin(now * 0.002) * 0.35);
            if (!motion.matches) requestFrame();
          }
        }
      }

      controls.update();
      renderer.render(scene, camera);
    };
    requestFrame();

    return () => {
      invalidate.current = null;
      setCamera.current = null;
      controls.removeEventListener("change", requestFrame);
      cancelAnimationFrame(raf);
      resize.disconnect();
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointerleave", onPointerLeave);
      controls.dispose();
      for (const d of disposables) d.dispose();
      instanced.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [data, mode, network, treeCoords]);

  if (webglError) {
    return <p className={styles.fallback}>{webglError}</p>;
  }

  return (
    <div className={styles.shell}>
      <div className={styles.toolbar}>
        <div className={styles.modeGroup} role="tablist" aria-label="3D view mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "tree"}
            className={styles.modeBtn}
            onClick={() => setMode("tree")}
          >
            3D Commit tree
          </button>
          {hasNetwork && (
            <button
              type="button"
              role="tab"
              aria-selected={mode === "network"}
              className={styles.modeBtn}
              onClick={() => setMode("network")}
            >
              3D File network
            </button>
          )}
        </div>
        <div className={styles.camGroup}>
          <button type="button" className={styles.camBtn} onClick={() => setCamera.current?.("reset")}>
            Reset
          </button>
          <button type="button" className={styles.camBtn} onClick={() => setCamera.current?.("top")}>
            Top
          </button>
          <button type="button" className={styles.camBtn} onClick={() => setCamera.current?.("side")}>
            Side
          </button>
          {mode === "tree" && (
            <label className={styles.followToggle}>
              <input type="checkbox" checked={followHead} onChange={(e) => setFollowHead(e.target.checked)} />
              <span>Follow replay</span>
            </label>
          )}
        </div>
      </div>

      <section className={styles.viewportWrap} aria-label="Interactive 3D commit graph">
        <div ref={hostRef} className={styles.viewport} />
        {tooltip && (
          <div
            className={styles.tooltip}
            data-tone={tooltip.tone}
            style={{
              left: `clamp(6px, ${tooltip.x + 14}px, 100% - 308px)`,
              top: `clamp(6px, ${tooltip.y - 12}px, 100% - 160px)`,
            }}
          >
            <p className={styles.tipTitle}>{tooltip.title}</p>
            <p className={styles.tipSub}>{tooltip.subtitle}</p>
            <p className={styles.tipMeta}>{tooltip.meta}</p>
          </div>
        )}
        <div className={styles.legend}>
          <span>
            <i className={styles.dotNormal} /> Commit
          </span>
          <span>
            <i className={styles.dotRed} /> Flagged
          </span>
          <span>
            <i className={styles.dotBlue} /> Highlighted / Tag
          </span>
          <span className={styles.hint}>Drag to orbit · Scroll to zoom · Click a node</span>
        </div>
      </section>
    </div>
  );
}
