"use client";

import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, Sparkles } from "@react-three/drei";
import * as THREE from "three";

function HeroObjects() {
  const group = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    if (!group.current) return;
    group.current.rotation.y += delta * 0.08;
    group.current.rotation.x = THREE.MathUtils.lerp(group.current.rotation.x, state.pointer.y * 0.12, 0.035);
    group.current.rotation.z = THREE.MathUtils.lerp(group.current.rotation.z, -state.pointer.x * 0.1, 0.035);
  });
  return (
    <group ref={group} position={[1.35, 0.35, 0]}>
      <Float speed={0.6} rotationIntensity={0.16} floatIntensity={0.2}>
        <mesh position={[0, 0, 0]}>
          <icosahedronGeometry args={[1.05, 1]} />
          <meshStandardMaterial color="#635bff" emissive="#242069" emissiveIntensity={0.55} metalness={0.42} roughness={0.26} wireframe />
        </mesh>
        <mesh position={[0, 0, 0]}>
          <torusGeometry args={[1.35, 0.012, 8, 100]} />
          <meshBasicMaterial color="#4fdbc8" />
        </mesh>
        <mesh position={[0, 0, 0]} rotation={[Math.PI / 2, 0.35, 0]}>
          <torusGeometry args={[1.58, 0.008, 6, 100]} />
          <meshBasicMaterial color="#3478f6" transparent opacity={0.8} />
        </mesh>
        <mesh position={[0, 0, 0]}>
          <octahedronGeometry args={[0.46, 0]} />
          <meshStandardMaterial color="#a5fff2" emissive="#1fbba9" emissiveIntensity={0.45} metalness={0.25} roughness={0.3} />
        </mesh>
      </Float>
      <Sparkles count={28} scale={[4.4, 4.4, 2]} size={2} speed={0.15} opacity={0.55} color="#bdc4ff" />
    </group>
  );
}

export default function LandingHeroScene() {
  const [enabled, setEnabled] = useState(false);
  const [visible, setVisible] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") || canvas.getContext("webgl");
    const supportsWebGL = Boolean(context);
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
    setEnabled(supportsWebGL && !reducedMotion && !lowPower && window.matchMedia("(min-width: 768px)").matches);
  }, []);
  useEffect(() => {
    if (!enabled || !root.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [enabled]);
  if (!enabled) return null;
  return (
    <div ref={root} className="absolute inset-0 hidden overflow-hidden opacity-75 md:block" aria-hidden="true">
      <Canvas frameloop={visible ? "always" : "never"} dpr={[1, 1.35]} camera={{ position: [0, 0, 5.2], fov: 42 }} gl={{ antialias: false, alpha: true, powerPreference: "low-power" }}>
        <ambientLight intensity={1.15} />
        <pointLight position={[2, 3, 3]} color="#776dff" intensity={12} distance={8} />
        <pointLight position={[-2, -2, 1]} color="#28d6c2" intensity={8} distance={8} />
        <HeroObjects />
      </Canvas>
    </div>
  );
}
