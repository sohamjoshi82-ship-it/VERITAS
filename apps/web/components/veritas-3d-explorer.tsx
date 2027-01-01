"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Layers,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Sun,
} from "lucide-react";
import {
  FINISH_PRESETS,
  OVERVIEW_CAMERA,
  STAGE_METADATA,
  buildVerificationCoreGroup,
  createProceduralTextures,
  createStudioEnvironment,
  createStudioRenderer,
  hasWebGLSupport,
  type MaterialFinish,
  type StageId,
  type StudioTheme,
} from "@/lib/veritas-scene-core";
import { cn } from "@/lib/utils";

const STAGE_ORDER: StageId[] = ["overview", "ast", "viva", "sandbox", "evidence"];
const FINISH_ORDER: MaterialFinish[] = ["slate", "brass", "obsidian"];

const THEME_PALETTES: Record<
  StudioTheme,
  {
    bg: number;
    fog: number;
    groundColor: number;
    gridPrimary: number;
    gridSecondary: number;
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
    keyIntensity: number;
    rimColor: number;
    rimIntensity: number;
  }
> = {
  dark: {
    bg: 0x0f121e,
    fog: 0x0f121e,
    groundColor: 0x161a2b,
    gridPrimary: 0x353c59,
    gridSecondary: 0x20253a,
    hemiSky: 0xbfd4ff,
    hemiGround: 0x151829,
    hemiIntensity: 0.9,
    keyIntensity: 2.8,
    rimColor: 0x746bff,
    rimIntensity: 1.5,
  },
  light: {
    bg: 0xeaf0f8,
    fog: 0xeaf0f8,
    groundColor: 0xf4f7fc,
    gridPrimary: 0xc2cde0,
    gridSecondary: 0xdce3ef,
    hemiSky: 0xffffff,
    hemiGround: 0x9aa9c4,
    hemiIntensity: 1.1,
    keyIntensity: 2.5,
    rimColor: 0x635bff,
    rimIntensity: 0.85,
  },
};

export default function Veritas3DExplorer() {
  const mountRef = useRef<HTMLDivElement>(null);

  const [stage, setStage] = useState<StageId>("overview");
  const [hoveredStage, setHoveredStage] = useState<Exclude<StageId, "overview"> | null>(null);
  const [explode, setExplode] = useState(0);
  const [finish, setFinish] = useState<MaterialFinish>("slate");
  const [studioTheme, setStudioTheme] = useState<StudioTheme>("dark");
  const [autoRotate, setAutoRotate] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  // Refs for imperative Three.js loop synchronization without recreating canvas
  const stateRef = useRef({
    stage: "overview" as StageId,
    explode: 0,
    finish: "slate" as MaterialFinish,
    theme: "dark" as StudioTheme,
    autoRotate: true,
    cameraGoalPos: null as THREE.Vector3 | null,
    cameraGoalTarget: null as THREE.Vector3 | null,
  });

  const applyThemeRef = useRef<((t: StudioTheme) => void) | null>(null);
  const applyFinishRef = useRef<((f: MaterialFinish) => void) | null>(null);
  const focusStageRef = useRef<((s: StageId) => void) | null>(null);

  // Sync theme with saved preference on mount
  useEffect(() => {
    const saved = window.localStorage.getItem("veritas.theme");
    if (saved === "light" || saved === "dark") {
      setStudioTheme(saved);
      stateRef.current.theme = saved;
    }
  }, []);

  // Keyboard shortcut: H toggles control dock
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "h" || e.key === "H") {
        setDockOpen((prev) => !prev);
      } else if (e.key === "r" || e.key === "R") {
        focusStageRef.current?.("overview");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    stateRef.current.stage = stage;
    focusStageRef.current?.(stage);
  }, [stage]);

  useEffect(() => {
    stateRef.current.explode = explode;
  }, [explode]);

  useEffect(() => {
    stateRef.current.finish = finish;
    applyFinishRef.current?.(finish);
  }, [finish]);

  useEffect(() => {
    stateRef.current.theme = studioTheme;
    applyThemeRef.current?.(studioTheme);
  }, [studioTheme]);

  useEffect(() => {
    stateRef.current.autoRotate = autoRotate;
  }, [autoRotate]);

  // Mount WebGL renderer once inside isolated container
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    if (!hasWebGLSupport()) {
      setWebglUnavailable(true);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    let isSoftwareGl = false;
    try {
      const created = createStudioRenderer(container, { alpha: false });
      renderer = created.renderer;
      isSoftwareGl = created.isSoftwareGl;
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const palette = THEME_PALETTES[stateRef.current.theme];
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(palette.bg);
    scene.fog = new THREE.FogExp2(palette.fog, 0.048);

    const env = createStudioEnvironment(renderer, scene);
    const textures = createProceduralTextures(renderer);
    const rig = buildVerificationCoreGroup(textures, {
      isSoftwareGl,
      initialFinish: stateRef.current.finish,
    });
    scene.add(rig.root);

    // Subtle grounded architectural studio floor
    const floorGeo = new THREE.CircleGeometry(28, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: palette.groundColor,
      roughness: 0.92,
      metalness: 0.08,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.y = -0.002;
    if (!isSoftwareGl) floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    let gridHelper = new THREE.GridHelper(22, 22, palette.gridPrimary, palette.gridSecondary);
    gridHelper.position.y = 0.002;
    scene.add(gridHelper);

    // Camera + OrbitControls
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
    camera.position.set(...OVERVIEW_CAMERA.position);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...OVERVIEW_CAMERA.target);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.minDistance = 2.8;
    controls.maxDistance = 12.5;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.autoRotate = stateRef.current.autoRotate;
    controls.autoRotateSpeed = 0.55;
    controls.update();

    // Cancel any scripted camera transition immediately when the user grabs the canvas
    controls.addEventListener("start", () => {
      stateRef.current.cameraGoalPos = null;
      stateRef.current.cameraGoalTarget = null;
    });

    // Studio lighting rig
    const hemi = new THREE.HemisphereLight(
      palette.hemiSky,
      palette.hemiGround,
      palette.hemiIntensity
    );
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, palette.keyIntensity);
    keyLight.position.set(6.5, 9.5, 6.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 2;
      keyLight.shadow.camera.far = 26;
      keyLight.shadow.camera.left = -5.5;
      keyLight.shadow.camera.right = 5.5;
      keyLight.shadow.camera.top = 5.5;
      keyLight.shadow.camera.bottom = -5.5;
      keyLight.shadow.bias = -0.0004;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(palette.rimColor, palette.rimIntensity);
    rimLight.position.set(-5.8, 3.8, -5.2);
    scene.add(rimLight);

    const fillTeal = new THREE.PointLight(0x14b8a6, 5.2, 11);
    fillTeal.position.set(-3.2, 1.4, 3.6);
    scene.add(fillTeal);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Imperative hooks wired to React controls
    applyThemeRef.current = (t: StudioTheme) => {
      const p = THEME_PALETTES[t];
      (scene.background as THREE.Color).setHex(p.bg);
      (scene.fog as THREE.FogExp2).color.setHex(p.fog);
      floorMat.color.setHex(p.groundColor);
      hemi.color.setHex(p.hemiSky);
      hemi.groundColor.setHex(p.hemiGround);
      hemi.intensity = p.hemiIntensity;
      keyLight.intensity = p.keyIntensity;
      rimLight.color.setHex(p.rimColor);
      rimLight.intensity = p.rimIntensity;

      scene.remove(gridHelper);
      gridHelper.geometry.dispose();
      if (Array.isArray(gridHelper.material)) gridHelper.material.forEach((m) => m.dispose());
      else gridHelper.material.dispose();
      gridHelper = new THREE.GridHelper(22, 22, p.gridPrimary, p.gridSecondary);
      gridHelper.position.y = 0.002;
      scene.add(gridHelper);
    };

    applyFinishRef.current = (f: MaterialFinish) => {
      rig.applyFinish(f);
    };

    focusStageRef.current = (s: StageId) => {
      rig.setActiveStage(s);
      if (s === "overview") {
        stateRef.current.cameraGoalPos = new THREE.Vector3(...OVERVIEW_CAMERA.position);
        stateRef.current.cameraGoalTarget = new THREE.Vector3(...OVERVIEW_CAMERA.target);
      } else {
        const meta = STAGE_METADATA[s];
        stateRef.current.cameraGoalPos = new THREE.Vector3(...meta.cameraPos);
        stateRef.current.cameraGoalTarget = new THREE.Vector3(...meta.cameraTarget);
      }
    };

    // Raycasting for hover & click stage inspection
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };
    let lastMoveTime = 0;

    const getHitStage = (clientX: number, clientY: number): Exclude<StageId, "overview"> | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(rig.stageHitTargets, false);
      if (hits.length > 0) {
        const id = hits[0].object.userData.stageId as Exclude<StageId, "overview"> | undefined;
        return id ?? null;
      }
      return null;
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastMoveTime < 32) return;
      lastMoveTime = now;
      const hit = getHitStage(e.clientX, e.clientY);
      renderer.domElement.style.cursor = hit ? "pointer" : "grab";
      setHoveredStage((prev) => (prev === hit ? prev : hit));
    };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (dist > 6) return; // ignore orbit drags
      const hit = getHitStage(e.clientX, e.clientY);
      if (hit) {
        setStage(hit);
      }
    };

    renderer.domElement.style.cursor = "grab";
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    let contextLost = false;
    const onLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onRestored = () => {
      contextLost = false;
    };
    renderer.domElement.addEventListener("webglcontextlost", onLost);
    renderer.domElement.addEventListener("webglcontextrestored", onRestored);

    let rafId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const scheduleNext = () => {
      if (disposed) return;
      if (isSoftwareGl) {
        rafId = window.setTimeout(() => {
          rafId = window.requestAnimationFrame(tick);
        }, 38) as unknown as number;
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (!contextLost && !document.hidden) {
        if (!reducedMotion) elapsed += dt;

        // Smooth camera preset transition (cancels on user interaction)
        const goalPos = stateRef.current.cameraGoalPos;
        const goalTarget = stateRef.current.cameraGoalTarget;
        if (goalPos && goalTarget) {
          const factor = 1 - Math.exp(-5.2 * dt);
          camera.position.lerp(goalPos, factor);
          controls.target.lerp(goalTarget, factor);
          if (camera.position.distanceTo(goalPos) < 0.03 && controls.target.distanceTo(goalTarget) < 0.02) {
            stateRef.current.cameraGoalPos = null;
            stateRef.current.cameraGoalTarget = null;
          }
        }

        controls.autoRotate =
          stateRef.current.autoRotate &&
          !reducedMotion &&
          stateRef.current.stage === "overview" &&
          !stateRef.current.cameraGoalPos;
        controls.update();

        rig.update(elapsed, dt, stateRef.current.explode, stateRef.current.stage);
        renderer.render(scene, camera);
      }

      scheduleNext();
    };

    rig.update(0.1, 0.016, stateRef.current.explode, stateRef.current.stage);
    renderer.render(scene, camera);
    scheduleNext();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("webglcontextlost", onLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onRestored);
      controls.dispose();
      rig.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      gridHelper.geometry.dispose();
      if (Array.isArray(gridHelper.material)) gridHelper.material.forEach((m) => m.dispose());
      else gridHelper.material.dispose();
      textures.dispose();
      env.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const isDark = studioTheme === "dark";
  const activeMeta = stage !== "overview" ? STAGE_METADATA[stage] : null;
  const hoverMeta = hoveredStage && stage === "overview" ? STAGE_METADATA[hoveredStage] : null;
  const displayMeta = activeMeta ?? hoverMeta;

  const panelSurface = isDark
    ? "bg-[#151827]/92 border-[#2C334D] text-[#F1F5FF]"
    : "bg-white/94 border-[#D5DCE8] text-[#111526]";
  const mutedText = isDark ? "text-[#9DA7C2]" : "text-[#4D5670]";

  if (webglUnavailable) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-dark-background px-6 text-center text-dark-on-background">
        <h1 className="font-headline text-headline-lg">3D Explorer unavailable</h1>
        <p className="mt-2 max-w-md font-body text-body-md text-dark-on-surface-muted">
          This browser does not expose WebGL acceleration. Return to the workspace to inspect assessments and evidence reports.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center gap-2 rounded bg-brand-indigo px-4 py-2 font-label text-label-md text-white hover:opacity-90"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to VERITAS
        </Link>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative h-screen w-screen overflow-hidden select-none",
        isDark ? "bg-[#0F121E]" : "bg-[#EAF0F8]"
      )}
    >
      {/* Dedicated WebGL canvas mount point (never unmounted by HUD re-renders) */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" aria-label="Interactive 3D VERITAS Verification Engine" />

      {/* Minimal top bar (quiet, zero clutter, solid/rgba surfaces — no backdrop-filter over WebGL) */}
      <header className="pointer-events-none fixed inset-x-0 top-0 z-20 flex items-start justify-between gap-4 p-5">
        <div className="pointer-events-auto flex flex-col gap-1">
          <div className="flex items-center gap-2.5">
            <span className="font-headline text-title-lg tracking-tight" style={{ color: isDark ? "#F4F7FF" : "#111526" }}>
              VERITAS
            </span>
            <span className={cn("font-mono text-mono-sm", mutedText)}>3D Pipeline Explorer</span>
          </div>
          <p className={cn("hidden max-w-sm font-body text-body-sm sm:block", mutedText)}>
            Drag to orbit, scroll to zoom, or click any stage tower to inspect how submissions are verified.
          </p>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <Link
            href="/"
            className={cn(
              "inline-flex h-9 items-center gap-2 whitespace-nowrap rounded border px-3 font-label text-label-sm shadow-sm transition-colors",
              panelSurface,
              isDark ? "hover:bg-[#1E2338]" : "hover:bg-[#F3F6FB]"
            )}
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Back to workspace</span>
          </Link>
        </div>
      </header>

      {/* Contextual stage inspection card — appears only on hover or stage selection */}
      {displayMeta && (
        <aside
          aria-live="polite"
          className={cn(
            "pointer-events-none fixed right-5 top-20 z-20 w-72 rounded-md border p-4 shadow-lg transition-opacity duration-200",
            panelSurface
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-title text-title-md">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: displayMeta.accent }}
                aria-hidden="true"
              />
              {displayMeta.label}
            </span>
          </div>
          <p className={cn("mt-2 font-body text-body-sm leading-relaxed", mutedText)}>
            {displayMeta.summary}
          </p>
          <ul className="mt-3 flex flex-col gap-1.5 border-t pt-2.5" style={{ borderColor: isDark ? "#2C334D" : "#D5DCE8" }}>
            {displayMeta.metrics.map((m) => (
              <li key={m} className="font-mono text-[11px]" style={{ color: isDark ? "#CBD5F0" : "#2D3650" }}>
                · {m}
              </li>
            ))}
          </ul>
        </aside>
      )}

      {/* Compact collapsible bottom control dock (<= 15% viewport footprint, solid rgba surface) */}
      <div className="fixed bottom-5 left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-2 px-3">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          aria-expanded={dockOpen}
          className={cn(
            "inline-flex items-center gap-1.5 whitespace-nowrap rounded border px-3 py-1 font-label text-[11px] shadow-sm transition-colors",
            panelSurface,
            isDark ? "hover:bg-[#1E2338]" : "hover:bg-[#F3F6FB]"
          )}
        >
          {dockOpen ? <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />}
          <span>{dockOpen ? "Hide controls" : "Show controls"}</span>
          <span className={cn("font-mono text-[10px]", mutedText)}>H</span>
        </button>

        {dockOpen && (
          <div
            role="toolbar"
            aria-label="3D pipeline explorer controls"
            className={cn(
              "flex flex-wrap items-center justify-center gap-x-4 gap-y-2.5 rounded-lg border px-4 py-2.5 shadow-lg",
              panelSurface
            )}
          >
            {/* Stage focus */}
            <div className="flex items-center gap-1" role="group" aria-label="Focus verification stage">
              {STAGE_ORDER.map((id) => {
                const active = stage === id;
                const label = id === "overview" ? "Overview" : STAGE_METADATA[id].shortLabel;
                const accent = id === "overview" ? "#635BFF" : STAGE_METADATA[id].accent;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStage(id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 font-label text-label-sm transition-colors",
                      active
                        ? "text-white shadow-sm"
                        : isDark
                          ? "text-[#B6C0DA] hover:bg-[#232940] hover:text-white"
                          : "text-[#3B445E] hover:bg-[#EBF0F7] hover:text-[#111526]"
                    )}
                    style={active ? { backgroundColor: accent } : undefined}
                  >
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="hidden h-5 w-px sm:block" style={{ backgroundColor: isDark ? "#2C334D" : "#D5DCE8" }} aria-hidden="true" />

            {/* Exploded view slider */}
            <label className="flex items-center gap-2 font-label text-[11px]">
              <Layers className={cn("h-3.5 w-3.5", mutedText)} aria-hidden="true" />
              <span className={mutedText}>Explode</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={explode}
                onChange={(e) => setExplode(parseFloat(e.target.value))}
                className="h-1.5 w-20 cursor-pointer accent-[#635BFF]"
                aria-label="Exploded view amount"
              />
              <span className="w-8 text-right font-mono text-[11px] tabular-nums">{Math.round(explode * 100)}%</span>
            </label>

            <div className="hidden h-5 w-px sm:block" style={{ backgroundColor: isDark ? "#2C334D" : "#D5DCE8" }} aria-hidden="true" />

            {/* Material finish swatches */}
            <div className="flex items-center gap-1.5" role="group" aria-label="Chassis material finish">
              {FINISH_ORDER.map((key) => {
                const preset = FINISH_PRESETS[key];
                const selected = finish === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-label={preset.label}
                    aria-pressed={selected}
                    title={preset.label}
                    onClick={() => setFinish(key)}
                    className={cn(
                      "h-5 w-5 rounded-full border transition-transform hover:scale-110",
                      selected ? "ring-2 ring-[#635BFF] ring-offset-1" : "opacity-80"
                    )}
                    style={{
                      backgroundColor: preset.swatch,
                      borderColor: isDark ? "#4A5473" : "#AAB6CC",
                    }}
                  />
                );
              })}
            </div>

            <div className="hidden h-5 w-px sm:block" style={{ backgroundColor: isDark ? "#2C334D" : "#D5DCE8" }} aria-hidden="true" />

            {/* Quick actions */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={studioTheme === "dark" ? "Switch to light studio" : "Switch to dark studio"}
                onClick={() => {
                  const next: StudioTheme = studioTheme === "dark" ? "light" : "dark";
                  setStudioTheme(next);
                  window.localStorage.setItem("veritas.theme", next);
                  document.documentElement.classList.toggle("dark", next === "dark");
                  document.documentElement.dataset.theme = next;
                }}
                className={cn(
                  "inline-flex h-7 w-7 items-center justify-center rounded transition-colors",
                  isDark ? "text-[#B6C0DA] hover:bg-[#232940]" : "text-[#3B445E] hover:bg-[#EBF0F7]"
                )}
              >
                {isDark ? <Sun className="h-3.5 w-3.5" aria-hidden="true" /> : <Moon className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
              <button
                type="button"
                aria-label={autoRotate ? "Pause rotation" : "Resume rotation"}
                aria-pressed={autoRotate}
                onClick={() => setAutoRotate((v) => !v)}
                className={cn(
                  "inline-flex h-7 w-7 items-center justify-center rounded transition-colors",
                  isDark ? "text-[#B6C0DA] hover:bg-[#232940]" : "text-[#3B445E] hover:bg-[#EBF0F7]"
                )}
              >
                {autoRotate ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
              <button
                type="button"
                aria-label="Reset camera view"
                title="Reset camera (R)"
                onClick={() => {
                  setStage("overview");
                  setExplode(0);
                  focusStageRef.current?.("overview");
                }}
                className={cn(
                  "inline-flex h-7 w-7 items-center justify-center rounded transition-colors",
                  isDark ? "text-[#B6C0DA] hover:bg-[#232940]" : "text-[#3B445E] hover:bg-[#EBF0F7]"
                )}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
