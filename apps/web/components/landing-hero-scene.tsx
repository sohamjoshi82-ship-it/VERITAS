"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  buildVerificationCoreGroup,
  createProceduralTextures,
  createStudioEnvironment,
  createStudioRenderer,
  hasWebGLSupport,
} from "@/lib/veritas-scene-core";

export default function LandingHeroScene() {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!hasWebGLSupport() || reducedMotion) {
      setFallback(true);
      return;
    }

    let renderer: THREE.WebGLRenderer;
    let isSoftwareGl = false;
    try {
      const created = createStudioRenderer(container, { alpha: true });
      renderer = created.renderer;
      isSoftwareGl = created.isSoftwareGl;
    } catch {
      setFallback(true);
      return;
    }

    const scene = new THREE.Scene();
    const env = createStudioEnvironment(renderer, scene);
    const textures = createProceduralTextures(renderer);
    const rig = buildVerificationCoreGroup(textures, {
      isSoftwareGl,
      initialFinish: "slate",
    });

    // Position the instrument slightly right-of-center so left hero copy reads effortlessly
    rig.root.position.set(1.25, -1.28, -0.35);
    rig.root.scale.setScalar(0.92);
    scene.add(rig.root);

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 45);
    camera.position.set(0.55, 2.35, 6.25);
    camera.lookAt(0.7, 0.15, -0.3);

    // Studio lighting rig: warm key + cool hemisphere fill + indigo/teal rims
    const hemi = new THREE.HemisphereLight(0xbcd3ff, 0x16192b, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.65);
    keyLight.position.set(5.5, 7.5, 5.2);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 20;
      keyLight.shadow.camera.left = -4.2;
      keyLight.shadow.camera.right = 4.2;
      keyLight.shadow.camera.top = 4.2;
      keyLight.shadow.camera.bottom = -4.2;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimIndigo = new THREE.DirectionalLight(0x766dff, 1.5);
    rimIndigo.position.set(-4.5, 3.2, -3.5);
    scene.add(rimIndigo);

    const rimTeal = new THREE.PointLight(0x14b8a6, 6.5, 12);
    rimTeal.position.set(-1.6, 0.8, 3.2);
    scene.add(rimTeal);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Smooth pointer parallax
    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerTarget.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerTarget.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    // ResizeObserver for responsive container sizing
    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    });
    resizeObserver.observe(container);

    // Pause when scrolled out of view or tab hidden
    let isVisible = true;
    const io = new IntersectionObserver(([entry]) => {
      isVisible = entry.isIntersecting;
    });
    io.observe(container);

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

    const scheduleNext = () => {
      if (disposed) return;
      if (isSoftwareGl) {
        rafId = window.setTimeout(() => {
          rafId = window.requestAnimationFrame(tick);
        }, 42) as unknown as number;
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const tick = (now: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (isVisible && !contextLost && !document.hidden) {
        elapsed += dt;
        const damp = 1 - Math.exp(-3.6 * dt);
        pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * damp;
        pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * damp;

        rig.root.rotation.y = elapsed * 0.16 + pointerCurrent.x * 0.28;
        rig.root.rotation.x = pointerCurrent.y * 0.08;
        rig.update(elapsed, dt, 0.08, "overview");
        renderer.render(scene, camera);
      }

      scheduleNext();
    };

    // Draw first frame immediately
    rig.update(0.1, 0.016, 0.08, "overview");
    renderer.render(scene, camera);
    scheduleNext();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      resizeObserver.disconnect();
      io.disconnect();
      renderer.domElement.removeEventListener("webglcontextlost", onLost);
      renderer.domElement.removeEventListener("webglcontextrestored", onRestored);
      rig.dispose();
      textures.dispose();
      env.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (fallback) {
    return (
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden opacity-45"
        aria-hidden="true"
      >
        <div
          className="h-full w-full"
          style={{
            background:
              "radial-gradient(circle at 74% 38%, rgba(99,91,255,0.42), transparent 46%), radial-gradient(circle at 60% 72%, rgba(20,184,166,0.28), transparent 44%)",
          }}
        />
      </div>
    );
  }

  return (
    <div
      ref={mountRef}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-hidden="true"
    />
  );
}
