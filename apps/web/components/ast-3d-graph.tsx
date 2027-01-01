"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Pause, Play, RotateCcw } from "lucide-react";
import type { ASTSummary } from "@/lib/types";
import {
  createProceduralTextures,
  createStudioEnvironment,
  createStudioRenderer,
  hasWebGLSupport,
} from "@/lib/veritas-scene-core";

export interface AstGraphNodeInfo {
  id: string;
  kind: "module" | "class" | "function" | "loop" | "conditional";
  label: string;
  detail: string;
  startLine: number;
  endLine: number;
  color: string;
}

interface Ast3DGraphProps {
  filename: string;
  ast: ASTSummary;
  selectedNodeId?: string | null;
  onSelectNode?: (node: AstGraphNodeInfo | null) => void;
}

const NODE_COLORS: Record<AstGraphNodeInfo["kind"], number> = {
  module: 0x635bff,
  class: 0x8b5cf6,
  function: 0x14b8a6,
  loop: 0x3478f6,
  conditional: 0xf59e0b,
};

const NODE_HEX: Record<AstGraphNodeInfo["kind"], string> = {
  module: "#635BFF",
  class: "#8B5CF6",
  function: "#14B8A6",
  loop: "#3478F6",
  conditional: "#F59E0B",
};

export default function Ast3DGraph({
  filename,
  ast,
  selectedNodeId,
  onSelectNode,
}: Ast3DGraphProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<AstGraphNodeInfo | null>(null);
  const [autoRotate, setAutoRotate] = useState(true);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const autoRotateRef = useRef(autoRotate);
  const onSelectRef = useRef(onSelectNode);
  const resetCamRef = useRef<(() => void) | null>(null);
  const selectedIdRef = useRef(selectedNodeId);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    onSelectRef.current = onSelectNode;
  }, [onSelectNode]);

  useEffect(() => {
    selectedIdRef.current = selectedNodeId;
  }, [selectedNodeId]);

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

    const isDark = document.documentElement.classList.contains("dark");
    const bgHex = isDark ? 0x0f121e : 0x131726;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.042);

    const env = createStudioEnvironment(renderer, scene);
    const textures = createProceduralTextures(renderer);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 60);
    camera.position.set(0, 4.9, 8.6);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.35, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.minDistance = 3.6;
    controls.maxDistance = 16;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.autoRotate = autoRotateRef.current;
    controls.autoRotateSpeed = 0.5;
    controls.update();

    resetCamRef.current = () => {
      camera.position.set(0, 4.9, 8.6);
      controls.target.set(0, 1.35, 0);
      controls.update();
    };

    // Studio lighting rig
    const hemi = new THREE.HemisphereLight(0xbcd3ff, 0x161a2b, 1.0);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 2.5);
    key.position.set(6, 9, 6);
    if (!isSoftwareGl) {
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.near = 1;
      key.shadow.camera.far = 24;
      key.shadow.camera.left = -6;
      key.shadow.camera.right = 6;
      key.shadow.camera.top = 6;
      key.shadow.camera.bottom = -6;
    }
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x635bff, 1.35);
    rim.position.set(-5, 4, -5);
    scene.add(rim);

    // Subtle ground grid + contact shadow
    const grid = new THREE.GridHelper(18, 18, 0x353c59, 0x20253a);
    grid.position.y = 0;
    scene.add(grid);

    const contactGeo = new THREE.PlaneGeometry(11, 11);
    contactGeo.rotateX(-Math.PI / 2);
    const contactMat = new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const contactMesh = new THREE.Mesh(contactGeo, contactMat);
    contactMesh.position.y = 0.005;
    scene.add(contactMesh);

    // Track geometries & materials for clean disposal
    const geos: THREE.BufferGeometry[] = [contactGeo];
    const mats: THREE.Material[] = [contactMat];
    const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
      geos.push(g);
      return g;
    };
    const trackM = <T extends THREE.Material>(m: T): T => {
      mats.push(m);
      return m;
    };

    const hitMeshes: THREE.Mesh[] = [];
    const nodeMeshes = new Map<string, { mat: THREE.MeshStandardMaterial; baseEmissive: number; group: THREE.Group; baseY: number }>();
    const nodePositions = new Map<string, THREE.Vector3>();
    const curves: { curve: THREE.CatmullRomCurve3; color: THREE.Color }[] = [];
    const recursiveHalos: THREE.Mesh[] = [];

    const graphGroup = new THREE.Group();
    scene.add(graphGroup);

    const makeNode = (
      info: AstGraphNodeInfo,
      pos: THREE.Vector3,
      geometry: THREE.BufferGeometry,
      radiusHit = 0.45,
      emissive = 0.36
    ) => {
      const g = new THREE.Group();
      g.position.copy(pos);

      const mat = trackM(
        new THREE.MeshStandardMaterial({
          color: NODE_COLORS[info.kind],
          emissive: NODE_COLORS[info.kind],
          emissiveIntensity: emissive,
          roughness: info.kind === "module" ? 0.24 : info.kind === "function" ? 0.3 : 0.36,
          metalness: info.kind === "module" ? 0.65 : 0.48,
        })
      );
      const mesh = new THREE.Mesh(trackG(geometry), mat);
      if (!isSoftwareGl) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
      g.add(mesh);

      // Brushed metal collar ring beneath structural nodes
      if (info.kind === "module" || info.kind === "class" || info.kind === "function") {
        const ringR = info.kind === "module" ? 0.68 : info.kind === "class" ? 0.44 : 0.32;
        const ring = new THREE.Mesh(
          trackG(new THREE.TorusGeometry(ringR, 0.022, 10, 32)),
          trackM(new THREE.MeshStandardMaterial({ color: 0xc2cbd9, metalness: 0.86, roughness: 0.26 }))
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = info.kind === "module" ? -0.18 : -0.14;
        g.add(ring);
      }

      const hit = new THREE.Mesh(
        trackG(new THREE.SphereGeometry(radiusHit, 10, 10)),
        trackM(new THREE.MeshBasicMaterial({ visible: false }))
      );
      hit.userData.nodeInfo = info;
      g.add(hit);
      hitMeshes.push(hit);

      nodeMeshes.set(info.id, { mat, baseEmissive: emissive, group: g, baseY: pos.y });
      nodePositions.set(info.id, pos.clone());
      graphGroup.add(g);
      return g;
    };

    const connectEdge = (from: THREE.Vector3, to: THREE.Vector3, colorHex: number, radius = 0.022, lift = 0.35) => {
      const mid = new THREE.Vector3().lerpVectors(from, to, 0.5);
      mid.y += lift;
      const curve = new THREE.CatmullRomCurve3([from.clone(), mid, to.clone()]);
      const tube = new THREE.Mesh(
        trackG(new THREE.TubeGeometry(curve, 18, radius, 8, false)),
        trackM(
          new THREE.MeshStandardMaterial({
            color: colorHex,
            emissive: colorHex,
            emissiveIntensity: 0.16,
            roughness: 0.42,
            metalness: 0.5,
          })
        )
      );
      graphGroup.add(tube);
      curves.push({ curve, color: new THREE.Color(colorHex) });
    };

    // === 1. Root Module Hub ===
    const rootPos = new THREE.Vector3(0, 2.75, 0);
    makeNode(
      {
        id: "module-root",
        kind: "module",
        label: filename,
        detail: `${ast.line_count} lines · ${ast.functions.length} functions · ${ast.classes.length} classes`,
        startLine: 1,
        endLine: Math.max(1, ast.line_count),
        color: NODE_HEX.module,
      },
      rootPos,
      new THREE.CylinderGeometry(0.55, 0.62, 0.34, 8),
      0.72,
      0.42
    );

    // Pedestal beneath module core linking softly to ground
    const pedestal = new THREE.Mesh(
      trackG(new THREE.CylinderGeometry(0.18, 0.44, 0.18, 8)),
      trackM(new THREE.MeshStandardMaterial({ color: 0x262d42, roughness: 0.72, metalness: 0.18 }))
    );
    pedestal.position.set(0, 0.09, 0);
    graphGroup.add(pedestal);

    // === 2. Classes (Tier 1) ===
    const classCount = ast.classes.length;
    ast.classes.forEach((cls, i) => {
      const ang = (i / Math.max(1, classCount)) * Math.PI * 2 + Math.PI / 6;
      const r = classCount === 1 ? 1.85 : 2.35;
      const pos = new THREE.Vector3(Math.cos(ang) * r, 2.0, Math.sin(ang) * r);
      makeNode(
        {
          id: `cls-${cls.name}-${i}`,
          kind: "class",
          label: `class ${cls.name}`,
          detail: `${cls.methods.length} method(s) · Lines ${cls.start_line}–${cls.end_line}`,
          startLine: cls.start_line,
          endLine: cls.end_line,
          color: NODE_HEX.class,
        },
        pos,
        new THREE.CylinderGeometry(0.36, 0.4, 0.34, 6),
        0.52,
        0.4
      );
      connectEdge(rootPos, pos, NODE_COLORS.class, 0.025, 0.42);
    });

    // === 3. Functions (Tier 2) ===
    const fnPositions = new Map<string, THREE.Vector3>();
    const recursiveSet = new Set(ast.recursive_functions ?? []);
    const fnCount = ast.functions.length;
    ast.functions.forEach((fn, i) => {
      const ang = (i / Math.max(1, fnCount)) * Math.PI * 2;
      const r = fnCount <= 3 ? 2.15 : 2.95;
      const span = Math.max(1, fn.end_line - fn.start_line);
      const heightScale = Math.min(1.8, 0.72 + span / 28);
      const pos = new THREE.Vector3(Math.cos(ang) * r, 1.32 + (i % 2) * 0.22, Math.sin(ang) * r);
      fnPositions.set(fn.name, pos);

      const nodeGroup = makeNode(
        {
          id: `fn-${fn.name}-${i}`,
          kind: "function",
          label: `def ${fn.name}(${fn.parameters.join(", ")})`,
          detail: `${recursiveSet.has(fn.name) ? "Recursive · " : ""}Lines ${fn.start_line}–${fn.end_line}`,
          startLine: fn.start_line,
          endLine: fn.end_line,
          color: NODE_HEX.function,
        },
        pos,
        new THREE.CylinderGeometry(0.24, 0.28, 0.36 * heightScale, 16),
        0.48,
        0.42
      );

      if (recursiveSet.has(fn.name)) {
        const halo = new THREE.Mesh(
          trackG(new THREE.TorusGeometry(0.42, 0.018, 8, 28)),
          trackM(new THREE.MeshStandardMaterial({ color: 0x5cf5e1, emissive: 0x14b8a6, emissiveIntensity: 0.7, metalness: 0.8, roughness: 0.2 }))
        );
        halo.rotation.x = Math.PI / 2.6;
        nodeGroup.add(halo);
        recursiveHalos.push(halo);
      }

      // Connect function to enclosing class if any, otherwise to module root
      const ownerClass = ast.classes.find(
        (c) => fn.start_line >= c.start_line && fn.end_line <= c.end_line
      );
      if (ownerClass) {
        const clsIdx = ast.classes.indexOf(ownerClass);
        const clsPos = nodePositions.get(`cls-${ownerClass.name}-${clsIdx}`);
        if (clsPos) connectEdge(clsPos, pos, NODE_COLORS.function, 0.02, 0.25);
        else connectEdge(rootPos, pos, NODE_COLORS.function, 0.02, 0.32);
      } else {
        connectEdge(rootPos, pos, NODE_COLORS.function, 0.02, 0.35);
      }
    });

    // === 4. Control Flow Nodes (Loops + Conditionals, capped for clean readability) ===
    const findAnchor = (line: number): THREE.Vector3 => {
      const ownerFn = ast.functions.find((f) => line >= f.start_line && line <= f.end_line);
      if (ownerFn && fnPositions.has(ownerFn.name)) return fnPositions.get(ownerFn.name)!;
      return rootPos;
    };

    ast.loops.slice(0, 12).forEach((lp, i) => {
      const anchor = findAnchor(lp.start_line);
      const ang = (i / Math.max(1, Math.min(12, ast.loops.length))) * Math.PI * 2 + 0.4;
      const pos = new THREE.Vector3(
        anchor.x + Math.cos(ang) * 0.82,
        Math.max(0.55, anchor.y - 0.62),
        anchor.z + Math.sin(ang) * 0.82
      );
      makeNode(
        {
          id: `loop-${lp.start_line}-${i}`,
          kind: "loop",
          label: `${lp.type} loop`,
          detail: `Lines ${lp.start_line}–${lp.end_line}`,
          startLine: lp.start_line,
          endLine: lp.end_line,
          color: NODE_HEX.loop,
        },
        pos,
        new THREE.TorusGeometry(0.16, 0.055, 10, 22),
        0.34,
        0.48
      );
      connectEdge(anchor, pos, NODE_COLORS.loop, 0.012, 0.12);
    });

    ast.conditionals.slice(0, 12).forEach((cond, i) => {
      const anchor = findAnchor(cond.start_line);
      const ang = (i / Math.max(1, Math.min(12, ast.conditionals.length))) * Math.PI * 2 + 1.1;
      const pos = new THREE.Vector3(
        anchor.x + Math.cos(ang) * 0.86,
        Math.max(0.45, anchor.y - 0.72),
        anchor.z + Math.sin(ang) * 0.86
      );
      makeNode(
        {
          id: `cond-${cond.start_line}-${i}`,
          kind: "conditional",
          label: cond.has_else ? "if / else branch" : "if branch",
          detail: `Lines ${cond.start_line}–${cond.end_line}`,
          startLine: cond.start_line,
          endLine: cond.end_line,
          color: NODE_HEX.conditional,
        },
        pos,
        new THREE.OctahedronGeometry(0.15, 0),
        0.32,
        0.44
      );
      connectEdge(anchor, pos, NODE_COLORS.conditional, 0.011, 0.1);
    });

    // === 5. Call-graph edges ===
    if (ast.call_edges?.length) {
      ast.call_edges.slice(0, 14).forEach((edge) => {
        const from = fnPositions.get(edge.caller);
        const to = fnPositions.get(edge.callee);
        if (from && to && from !== to) {
          connectEdge(from, to, 0x4fdbc8, 0.016, 0.55);
        }
      });
    }

    // === 6. Instanced Signal Beads flowing along edges ===
    const packetCount = Math.min(48, Math.max(0, curves.length * 2));
    let packetMesh: THREE.InstancedMesh | null = null;
    const packetMeta: { curveIdx: number; offset: number; speed: number }[] = [];
    if (packetCount > 0) {
      packetMesh = new THREE.InstancedMesh(
        trackG(new THREE.SphereGeometry(0.036, 10, 8)),
        trackM(new THREE.MeshBasicMaterial({ color: 0xffffff })),
        packetCount
      );
      for (let i = 0; i < packetCount; i++) {
        const ci = i % curves.length;
        packetMeta.push({ curveIdx: ci, offset: (i * 0.37) % 1, speed: 0.25 + (i % 3) * 0.06 });
        packetMesh.setColorAt(i, curves[ci].color);
      }
      if (packetMesh.instanceColor) packetMesh.instanceColor.needsUpdate = true;
      packetMesh.computeBoundingSphere();
      graphGroup.add(packetMesh);
    }

    // Subtle ambient orbital dust for depth
    const starCount = Math.max(12, Math.min(44, ast.imports.length * 4 + ast.returns.length * 3));
    const microCloud = new THREE.InstancedMesh(
      trackG(new THREE.OctahedronGeometry(0.032, 0)),
      trackM(new THREE.MeshStandardMaterial({ color: 0x9aa9d9, roughness: 0.35, metalness: 0.5 })),
      starCount
    );
    const tmpM = new THREE.Matrix4();
    const tmpP = new THREE.Vector3();
    const tmpQ = new THREE.Quaternion();
    const tmpS = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < starCount; i++) {
      const a = (i / starCount) * Math.PI * 2;
      const r = 3.9 + (i % 4) * 0.38;
      tmpP.set(Math.cos(a) * r, 0.7 + ((i * 0.43) % 2.6), Math.sin(a) * r);
      tmpS.setScalar(0.65 + (i % 3) * 0.28);
      tmpM.compose(tmpP, tmpQ, tmpS);
      microCloud.setMatrixAt(i, tmpM);
    }
    microCloud.instanceMatrix.needsUpdate = true;
    microCloud.computeBoundingSphere();
    graphGroup.add(microCloud);

    // Raycasting
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };
    let hoveredId: string | null = null;
    let lastMove = 0;

    const getHitNode = (cx: number, cy: number): AstGraphNodeInfo | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointer.x = ((cx - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((cy - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        return (hits[0].object.userData.nodeInfo as AstGraphNodeInfo) ?? null;
      }
      return null;
    };

    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastMove < 32) return;
      lastMove = now;
      const info = getHitNode(e.clientX, e.clientY);
      hoveredId = info?.id ?? null;
      renderer.domElement.style.cursor = info ? "pointer" : "grab";
      setHovered((prev) => (prev?.id === info?.id ? prev : info));
    };

    const onDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const info = getHitNode(e.clientX, e.clientY);
      onSelectRef.current?.(info);
    };

    renderer.domElement.style.cursor = "grab";
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      if (!document.hidden) {
        elapsed += dt;
        controls.autoRotate = autoRotateRef.current;
        controls.update();

        // Subtle bob & active/hover highlight
        let idx = 0;
        nodeMeshes.forEach((entry, id) => {
          idx += 1;
          entry.group.position.y = entry.baseY + Math.sin(elapsed * 1.15 + idx * 0.7) * 0.045;
          const isActive = id === hoveredId || id === selectedIdRef.current;
          entry.mat.emissiveIntensity = isActive ? 1.05 : entry.baseEmissive;
        });

        for (let i = 0; i < recursiveHalos.length; i++) {
          recursiveHalos[i].rotation.z = elapsed * 1.1;
        }

        if (packetMesh) {
          for (let i = 0; i < packetMeta.length; i++) {
            const p = packetMeta[i];
            const t = (p.offset + elapsed * p.speed) % 1;
            curves[p.curveIdx].curve.getPointAt(t, tmpP);
            tmpS.setScalar(0.8 + Math.sin(t * Math.PI) * 0.45);
            tmpQ.identity();
            tmpM.compose(tmpP, tmpQ, tmpS);
            packetMesh.setMatrixAt(i, tmpM);
          }
          packetMesh.instanceMatrix.needsUpdate = true;
        }

        renderer.render(scene, camera);
      }

      if (isSoftwareGl) {
        rafId = window.setTimeout(() => {
          rafId = window.requestAnimationFrame(tick);
        }, 42) as unknown as number;
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    renderer.render(scene, camera);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      controls.dispose();
      grid.geometry.dispose();
      if (Array.isArray(grid.material)) grid.material.forEach((m) => m.dispose());
      else grid.material.dispose();
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      textures.dispose();
      env.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [ast, filename]);

  if (webglUnavailable) {
    return (
      <div className="flex h-64 items-center justify-center rounded-lg border border-light-outline-subtle bg-[#0F121E] px-6 text-center text-sm text-[#9DA7C2]">
        WebGL is unavailable in this browser. The extracted AST summary and source code remain available below.
      </div>
    );
  }

  return (
    <div className="relative h-[380px] w-full overflow-hidden rounded-lg border border-[#2C334D] bg-[#0F121E]">
      <div ref={mountRef} className="h-full w-full" aria-label="Interactive 3D Abstract Syntax Tree graph" />

      {/* Top-left compact legend (solid rgba surface, no backdrop-filter over WebGL) */}
      <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded border border-[#2C334D] bg-[#141827]/92 px-3 py-1.5 font-mono text-[11px] text-[#CBD5F0]">
        {(
          [
            ["Module", NODE_HEX.module],
            ["Class", NODE_HEX.class],
            ["Function", NODE_HEX.function],
            ["Loop", NODE_HEX.loop],
            ["Branch", NODE_HEX.conditional],
          ] as const
        ).map(([label, hex]) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: hex }} aria-hidden="true" />
            {label}
          </span>
        ))}
      </div>

      {/* Top-right controls */}
      <div className="absolute right-3 top-3 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setAutoRotate((v) => !v)}
          aria-label={autoRotate ? "Pause rotation" : "Resume rotation"}
          className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#2C334D] bg-[#141827]/92 text-[#CBD5F0] transition-colors hover:bg-[#1E243B]"
        >
          {autoRotate ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => resetCamRef.current?.()}
          aria-label="Reset 3D AST camera"
          className="inline-flex h-8 w-8 items-center justify-center rounded border border-[#2C334D] bg-[#141827]/92 text-[#CBD5F0] transition-colors hover:bg-[#1E243B]"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Bottom hover / hint readout */}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3">
        <div className="rounded border border-[#2C334D] bg-[#141827]/92 px-3 py-1.5 font-body text-xs text-[#E4E9F8]">
          {hovered ? (
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: hovered.color }} aria-hidden="true" />
              <span className="font-mono font-medium">{hovered.label}</span>
              <span className="text-[#9DA7C2]">· {hovered.detail}</span>
            </span>
          ) : (
            <span className="text-[#9DA7C2]">Drag to orbit · Scroll to zoom · Click any node to highlight its lines in code</span>
          )}
        </div>
      </div>
    </div>
  );
}
