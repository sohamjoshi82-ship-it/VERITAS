"use client";

import React, { useEffect, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float } from "@react-three/drei";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import * as THREE from "three";

type AvatarRole = "student" | "faculty";

/**
 * 3D avatar figure. Adds:
 *  - pointer-driven head tracking (existing behaviour)
 *  - a periodic blink cycle for both eyes
 *  - a subtle idle "breathing" bob so the character feels alive
 */
function AvatarFigure({ role }: { role: AvatarRole }) {
  const group = useRef<THREE.Group>(null);
  const leftEye = useRef<THREE.Mesh>(null);
  const rightEye = useRef<THREE.Mesh>(null);
  const blink = useRef({ next: 1.6, closing: false, t: 0 });
  const jacket = role === "student" ? "#635bff" : "#14a998";

  useFrame((state, delta) => {
    if (group.current) {
      group.current.rotation.y = THREE.MathUtils.lerp(group.current.rotation.y, state.pointer.x * 0.28, 0.045);
      group.current.rotation.x = THREE.MathUtils.lerp(group.current.rotation.x, -state.pointer.y * 0.12, 0.045);
      // Idle breathing — a gentle vertical drift independent of pointer input.
      group.current.position.y = Math.sin(state.clock.elapsedTime * 0.9) * 0.03;
    }

    // Blink cycle: quick close/open followed by a randomised idle delay.
    const b = blink.current;
    b.t += delta;
    if (!b.closing && b.t >= b.next) {
      b.closing = true;
      b.t = 0;
    }
    let scaleY = 1;
    if (b.closing) {
      if (b.t < 0.07) scaleY = 1 - b.t / 0.07;
      else if (b.t < 0.14) scaleY = (b.t - 0.07) / 0.07;
      else {
        b.closing = false;
        b.t = 0;
        b.next = 2.2 + Math.random() * 2.8;
      }
    }
    const sy = Math.max(0.08, scaleY);
    if (leftEye.current) leftEye.current.scale.y = sy;
    if (rightEye.current) rightEye.current.scale.y = sy;
  });

  return (
    <Float speed={0.7} rotationIntensity={0.05} floatIntensity={0.08}>
      <group ref={group}>
        {/* Head */}
        <mesh position={[0, 1.32, 0]}>
          <sphereGeometry args={[0.42, 28, 24]} />
          <meshStandardMaterial color="#e8b99e" roughness={0.72} metalness={0.02} />
        </mesh>
        {/* Hair cap + side volume */}
        <mesh position={[0, 1.53, -0.025]} scale={[1.03, 0.56, 0.98]}>
          <sphereGeometry args={[0.42, 24, 18]} />
          <meshStandardMaterial color={role === "student" ? "#282442" : "#1f293b"} roughness={0.86} metalness={0.04} />
        </mesh>
        {/* Ears */}
        <mesh position={[-0.4, 1.3, 0]}>
          <sphereGeometry args={[0.07, 12, 10]} />
          <meshStandardMaterial color="#dfac90" roughness={0.75} />
        </mesh>
        <mesh position={[0.4, 1.3, 0]}>
          <sphereGeometry args={[0.07, 12, 10]} />
          <meshStandardMaterial color="#dfac90" roughness={0.75} />
        </mesh>
        {/* Neck */}
        <mesh position={[0, 0.92, 0]}>
          <cylinderGeometry args={[0.14, 0.16, 0.22, 16]} />
          <meshStandardMaterial color="#dda98d" roughness={0.74} />
        </mesh>
        {/* Shoulders / Jacket */}
        <mesh position={[0, 0.5, 0]}>
          <capsuleGeometry args={[0.47, 0.56, 6, 18]} />
          <meshStandardMaterial color={jacket} roughness={0.58} metalness={0.12} />
        </mesh>
        {/* White inner shirt collar */}
        <mesh position={[0, 0.85, 0.08]} rotation={[0.28, 0, 0]}>
          <cylinderGeometry args={[0.22, 0.28, 0.14, 16]} />
          <meshStandardMaterial color="#f1f4fa" roughness={0.68} />
        </mesh>
        {/* Metallic shoulder/lapel trim ring */}
        <mesh position={[0, 0.81, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.31, 0.028, 10, 32]} />
          <meshStandardMaterial color={role === "student" ? "#a6a0ff" : "#56dfd0"} metalness={0.78} roughness={0.26} />
        </mesh>
        {/* Glasses accent for faculty / headphone band for student */}
        {role === "faculty" ? (
          <group position={[0, 1.35, 0.36]}>
            <mesh position={[-0.14, 0, 0]}>
              <torusGeometry args={[0.085, 0.012, 8, 24]} />
              <meshStandardMaterial color="#2a3142" metalness={0.82} roughness={0.22} />
            </mesh>
            <mesh position={[0.14, 0, 0]}>
              <torusGeometry args={[0.085, 0.012, 8, 24]} />
              <meshStandardMaterial color="#2a3142" metalness={0.82} roughness={0.22} />
            </mesh>
            <mesh position={[0, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.01, 0.01, 0.11, 8]} />
              <meshStandardMaterial color="#2a3142" metalness={0.82} roughness={0.22} />
            </mesh>
          </group>
        ) : (
          <group position={[0, 1.35, 0]}>
            <mesh rotation={[0, 0, 0]}>
              <torusGeometry args={[0.45, 0.022, 10, 28, Math.PI]} />
              <meshStandardMaterial color="#c9d2e6" metalness={0.82} roughness={0.25} />
            </mesh>
            <mesh position={[-0.45, -0.02, 0]} rotation={[0, Math.PI / 2, 0]}>
              <cylinderGeometry args={[0.095, 0.095, 0.06, 16]} />
              <meshStandardMaterial color="#635bff" metalness={0.5} roughness={0.32} />
            </mesh>
            <mesh position={[0.45, -0.02, 0]} rotation={[0, Math.PI / 2, 0]}>
              <cylinderGeometry args={[0.095, 0.095, 0.06, 16]} />
              <meshStandardMaterial color="#635bff" metalness={0.5} roughness={0.32} />
            </mesh>
          </group>
        )}
        {/* Precision metallic outer halo */}
        <mesh position={[0, 1.82, 0]} rotation={[Math.PI / 2.08, 0.12, 0]}>
          <torusGeometry args={[0.84, 0.024, 10, 56]} />
          <meshStandardMaterial
            color={role === "student" ? "#9e97ff" : "#5be2d2"}
            emissive={role === "student" ? "#463cd4" : "#0e8a7d"}
            emissiveIntensity={0.35}
            metalness={0.82}
            roughness={0.22}
          />
        </mesh>
        {/* Eyes */}
        <mesh ref={leftEye} position={[-0.14, 1.35, 0.365]}>
          <sphereGeometry args={[0.036, 10, 10]} />
          <meshStandardMaterial color="#1f2433" roughness={0.18} metalness={0.1} />
        </mesh>
        <mesh ref={rightEye} position={[0.14, 1.35, 0.365]}>
          <sphereGeometry args={[0.036, 10, 10]} />
          <meshStandardMaterial color="#1f2433" roughness={0.18} metalness={0.1} />
        </mesh>
        {/* Smile */}
        <mesh position={[0, 1.24, 0.4]} rotation={[0, 0, Math.PI]}>
          <torusGeometry args={[0.068, 0.012, 8, 20, Math.PI]} />
          <meshStandardMaterial color="#a75b50" roughness={0.62} />
        </mesh>
      </group>
    </Float>
  );
}

/** 2D illustrated fallback with a lightweight blink animation. */
function FlatAvatar({ role, animate }: { role: AvatarRole; animate: boolean }) {
  const accent = role === "student" ? "#635bff" : "#14a998";
  const eyes = (
    <>
      <motion.circle
        cx="51"
        cy="50"
        r="2"
        fill="#292d3b"
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={animate ? { scaleY: [1, 1, 0.1, 1, 1] } : undefined}
        transition={animate ? { duration: 4.6, times: [0, 0.86, 0.9, 0.94, 1], repeat: Infinity } : undefined}
      />
      <motion.circle
        cx="69"
        cy="50"
        r="2"
        fill="#292d3b"
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
        animate={animate ? { scaleY: [1, 1, 0.1, 1, 1] } : undefined}
        transition={animate ? { duration: 4.6, times: [0, 0.86, 0.9, 0.94, 1], repeat: Infinity } : undefined}
      />
    </>
  );
  return (
    <svg
      viewBox="0 0 120 120"
      className="h-28 w-28"
      role="img"
      aria-label={`${role === "student" ? "Student" : "Teacher"} illustrated avatar`}
    >
      <circle cx="60" cy="60" r="53" fill="currentColor" opacity=".06" />
      <circle cx="60" cy="48" r="24" fill="#e8b99e" />
      <path d="M36 47c0-19 11-29 25-29 15 0 25 11 24 30-7-9-15-12-25-12-8 0-15 4-24 11Z" fill="#2d2945" />
      <path d="M20 112c3-25 17-37 40-37s37 12 40 37" fill={accent} />
      {eyes}
      <path d="M53 62q7 5 14 0" fill="none" stroke="#a75b50" strokeWidth="2" strokeLinecap="round" />
      <circle cx="60" cy="60" r="53" fill="none" stroke={accent} strokeWidth="2" opacity=".45" />
    </svg>
  );
}

export default function RoleAvatar({
  role,
  name,
  message,
}: {
  role: AvatarRole;
  name: string;
  /** Optional contextual message shown in a small speech bubble. */
  message?: string;
}) {
  const reducedMotion = useReducedMotion();
  const [mode, setMode] = useState<"3d" | "2d">("3d");
  const [supported, setSupported] = useState(false);
  const title = role === "student" ? "Student" : "Faculty";
  useEffect(() => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") || canvas.getContext("webgl");
    const webgl = Boolean(context);
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    setSupported(webgl);
  }, []);
  const use3d = mode === "3d" && supported && !reducedMotion;
  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, scale: 0.92, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      whileHover={reducedMotion ? undefined : { scale: 1.035 }}
      transition={{ duration: reducedMotion ? 0 : 0.55, ease: "easeOut" }}
      className="flex w-36 shrink-0 flex-col items-center gap-1.5"
    >
      <div className="relative">
        <div
          className="relative h-32 w-32 overflow-hidden rounded-full border border-light-outline-subtle bg-light-surface-subtle shadow-inner"
          aria-label={`${title} avatar for ${name}`}
        >
          {use3d ? (
            <Canvas
              dpr={[1, 1.5]}
              camera={{ position: [0, 0.65, 4.35], fov: 36 }}
              gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.08 }}
            >
              <hemisphereLight args={["#eef3ff", "#252b42", 1.1]} />
              <directionalLight position={[3, 4.5, 4]} color="#fff3e0" intensity={1.8} />
              <directionalLight position={[-3, 2, -2]} color={role === "student" ? "#8b83ff" : "#3ed3c2"} intensity={0.95} />
              <AvatarFigure role={role} />
            </Canvas>
          ) : (
            <div className="grid h-full place-items-center">
              <FlatAvatar role={role} animate={!reducedMotion} />
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1 rounded-full border border-light-outline-subtle bg-light-surface px-1 py-0.5">
        <button type="button" aria-label="Show 3D avatar" aria-pressed={mode === "3d"} onClick={() => setMode("3d")} className={`rounded-full px-2 py-0.5 font-label text-[10px] ${mode === "3d" ? "bg-primary-tint text-light-primary" : "text-light-on-surface-muted"}`}>3D</button>
        <button type="button" aria-label="Show 2D avatar" aria-pressed={mode === "2d"} onClick={() => setMode("2d")} className={`rounded-full px-2 py-0.5 font-label text-[10px] ${mode === "2d" ? "bg-primary-tint text-light-primary" : "text-light-on-surface-muted"}`}>2D</button>
      </div>

      {/* Contextual speech bubble — appears only when a message is supplied. */}
      <AnimatePresence>
        {message && (
          <motion.div
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.94 }}
            transition={{ duration: reducedMotion ? 0 : 0.25, delay: reducedMotion ? 0 : 0.4 }}
            className="w-full rounded-md border border-light-outline-subtle bg-light-surface px-3 py-2 text-center shadow-sm"
          >
            <p className="font-body text-body-sm text-light-on-surface-muted">{message}</p>
          </motion.div>
        )}
      </AnimatePresence>

      {!supported && mode === "3d" && <span className="text-center font-body text-[10px] text-light-on-surface-subtle">2D view for this device</span>}
    </motion.div>
  );
}
