"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, OrbitControls, Sparkles } from "@react-three/drei";
import { motion, useReducedMotion } from "framer-motion";
import * as THREE from "three";
import type { AssessmentActivityItem, ConceptMasteryItem, MasteryLevel } from "@/lib/types";

type Skill = Pick<ConceptMasteryItem, "concept" | "mastery" | "evidence_sources">;

function supportsWebGL() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2") || canvas.getContext("webgl");
  if (!context) return false;
  context.getExtension("WEBGL_lose_context")?.loseContext();
  return true;
}

const masteryHeight: Record<MasteryLevel, number> = {
  Strong: 1.25,
  Developing: 0.82,
  "Needs improvement": 0.48,
  "Insufficient evidence": 0.22,
};
const masteryColor: Record<MasteryLevel, string> = {
  Strong: "#36d6bd",
  Developing: "#7497ff",
  "Needs improvement": "#ffae62",
  "Insufficient evidence": "#8a91a5",
};

function ProgressOrb({ progress, dark }: { progress: number; dark: boolean }) {
  const group = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    if (group.current) {
      group.current.rotation.y += delta * 0.12;
      group.current.rotation.x = Math.sin(state.clock.elapsedTime * 0.18) * 0.08;
    }
  });
  const fill = Math.max(0.035, Math.PI * Math.min(1, Math.max(0, progress)));
  return (
    <Float speed={0.55} rotationIntensity={0.08} floatIntensity={0.12}>
      <group ref={group}>
        <mesh>
          <sphereGeometry args={[0.88, 36, 26]} />
          <meshStandardMaterial
            color={dark ? "#20263d" : "#dde3f2"}
            roughness={0.62}
            metalness={0.22}
            transparent
            opacity={0.28}
          />
        </mesh>
        <mesh>
          <icosahedronGeometry args={[0.92, 1]} />
          <meshBasicMaterial color={dark ? "#8b98be" : "#8f9bc0"} wireframe transparent opacity={0.22} />
        </mesh>
        {progress > 0 && (
          <mesh>
            <sphereGeometry args={[0.9, 44, 34, 0, Math.PI * 2, 0, fill]} />
            <meshStandardMaterial
              color={dark ? "#38d8c5" : "#5a50f2"}
              emissive={dark ? "#0f776e" : "#2f26a6"}
              emissiveIntensity={0.38}
              roughness={0.22}
              metalness={0.38}
              transparent
              opacity={0.9}
            />
          </mesh>
        )}
        <mesh rotation={[Math.PI / 2.4, 0.15, 0]}>
          <torusGeometry args={[1.1, 0.022, 10, 84, Math.PI * 2 * Math.min(1, Math.max(0.02, progress))]} />
          <meshStandardMaterial color="#48d8ca" emissive="#12998e" emissiveIntensity={0.38} metalness={0.78} roughness={0.24} />
        </mesh>
        <mesh rotation={[-Math.PI / 3.1, 0.4, 0.2]}>
          <torusGeometry args={[1.24, 0.012, 8, 72]} />
          <meshStandardMaterial color={dark ? "#8a95b8" : "#6b7699"} metalness={0.85} roughness={0.28} />
        </mesh>
      </group>
    </Float>
  );
}

function SkillBars({ skills, onSelect }: { skills: Skill[]; onSelect: (skill: Skill | null) => void }) {
  return (
    <group position={[-2.25, -1.25, 0]}>
      {skills.map((skill, index) => {
        const height = masteryHeight[skill.mastery];
        const x = index * 0.43;
        return (
          <group key={skill.concept} position={[x, 0, 0]}>
            <mesh
              position={[0, height / 2, 0]}
              onPointerOver={(event) => { event.stopPropagation(); onSelect(skill); document.body.style.cursor = "pointer"; }}
              onPointerOut={() => { onSelect(null); document.body.style.cursor = "auto"; }}
            >
              <boxGeometry args={[0.25, height, 0.25]} />
              <meshStandardMaterial color={masteryColor[skill.mastery]} emissive={masteryColor[skill.mastery]} emissiveIntensity={0.2} roughness={0.32} />
            </mesh>
            <mesh position={[0, 0.025, 0]}>
              <cylinderGeometry args={[0.18, 0.18, 0.035, 12]} />
              <meshStandardMaterial color="#8790aa" metalness={0.55} roughness={0.36} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

function Trophy({ position, unlocked, scale = 1 }: { position: [number, number, number]; unlocked: boolean; scale?: number }) {
  const group = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (group.current && unlocked) group.current.rotation.y = Math.sin(state.clock.elapsedTime * 0.55 + position[0]) * 0.16;
  });
  const color = unlocked ? "#e9b54f" : "#6f778d";
  return (
    <group ref={group} position={position} scale={scale}>
      {/* Grounded matte slate plinth */}
      <mesh position={[0, -0.05, 0]}>
        <cylinderGeometry args={[0.31, 0.34, 0.09, 8]} />
        <meshStandardMaterial color={unlocked ? "#2a3044" : "#303647"} roughness={0.74} metalness={0.15} />
      </mesh>
      {/* Stepped metallic base collar */}
      <mesh position={[0, 0.04, 0]}>
        <cylinderGeometry args={[0.24, 0.28, 0.08, 16]} />
        <meshStandardMaterial color={color} metalness={0.82} roughness={0.26} />
      </mesh>
      {/* Stem */}
      <mesh position={[0, 0.16, 0]}>
        <cylinderGeometry args={[0.075, 0.11, 0.18, 16]} />
        <meshStandardMaterial color={color} metalness={0.86} roughness={0.22} />
      </mesh>
      {/* Cup body */}
      <mesh position={[0, 0.35, 0]}>
        <cylinderGeometry args={[0.23, 0.13, 0.26, 20]} />
        <meshStandardMaterial
          color={color}
          metalness={0.88}
          roughness={0.2}
          emissive={unlocked ? "#7c4e12" : "#1c202c"}
          emissiveIntensity={unlocked ? 0.25 : 0.05}
        />
      </mesh>
      {/* Cup rim */}
      <mesh position={[0, 0.48, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.23, 0.022, 10, 24]} />
        <meshStandardMaterial color={unlocked ? "#f7ce75" : "#80889f"} metalness={0.9} roughness={0.18} />
      </mesh>
      {/* Handles */}
      <mesh position={[-0.24, 0.35, 0]} rotation={[0, 0, Math.PI / 2]}>
        <torusGeometry args={[0.11, 0.028, 8, 16, Math.PI]} />
        <meshStandardMaterial color={color} metalness={0.84} roughness={0.24} />
      </mesh>
      <mesh position={[0.24, 0.35, 0]} rotation={[0, 0, -Math.PI / 2]}>
        <torusGeometry args={[0.11, 0.028, 8, 16, Math.PI]} />
        <meshStandardMaterial color={color} metalness={0.84} roughness={0.24} />
      </mesh>
    </group>
  );
}

function MilestoneTrophies({ verifiedCount }: { verifiedCount: number }) {
  return <>{[1, 3, 5, 10].map((target, index) => <Trophy key={target} position={[-2.65 + index * 1.77, -0.25, 0]} scale={0.85} unlocked={verifiedCount >= target} />)}</>;
}

function Scene({ progress, skills, dark, onSkill }: { progress: number; skills: Skill[]; dark: boolean; onSkill: (skill: Skill | null) => void }) {
  return (
    <>
      <hemisphereLight args={[dark ? "#b9ceff" : "#ffffff", dark ? "#191e30" : "#8c9bb8", dark ? 0.95 : 1.15]} />
      <directionalLight position={[4, 6, 5]} color="#fff2dc" intensity={1.9} />
      <directionalLight position={[-3.5, 2, -2]} color="#635bff" intensity={0.95} />
      <pointLight position={[-3, -1, 2]} color="#14b8a6" intensity={5.5} distance={9} />
      <ProgressOrb progress={progress} dark={dark} />
      <SkillBars skills={skills} onSelect={onSkill} />
      <Sparkles count={18} scale={[5.8, 3.8, 2]} size={1.3} speed={0.12} opacity={0.32} color={dark ? "#b6c2ff" : "#635bff"} />
      <OrbitControls enablePan={false} minDistance={4.5} maxDistance={8} rotateSpeed={0.42} enableDamping dampingFactor={0.07} />
    </>
  );
}

function SkillFallback({ skills }: { skills: Skill[] }) {
  const prefersReducedMotion = useReducedMotion();
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3" aria-label="Evidence-backed concept mastery">
      {skills.map((skill) => (
        <li key={skill.concept} className="min-w-0">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="truncate font-body text-body-sm text-light-on-surface">{skill.concept}</span>
            <span className="shrink-0 font-label text-label-sm text-light-on-surface-muted">{skill.mastery}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-light-surface-subtle" role="img" aria-label={`${skill.concept}: ${skill.mastery}`}>
            <motion.div
              className="h-full rounded-full"
              style={{ backgroundColor: masteryColor[skill.mastery] }}
              initial={prefersReducedMotion ? false : { width: 0 }}
              animate={{ width: `${(masteryHeight[skill.mastery] / 1.25) * 100}%` }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.75, ease: "easeOut" }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StudentProgressExperience({ total, completed, concepts }: { total: number; completed: number; concepts: ConceptMasteryItem[] }) {
  const prefersReducedMotion = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const [dark, setDark] = useState(false);
  const [lowPower, setLowPower] = useState(true);
  const [visible, setVisible] = useState(false);
  const [view, setView] = useState<"3d" | "2d">("3d");
  const [selected, setSelected] = useState<Skill | null>(null);
  useEffect(() => {
    const update = () => {
      setDark(document.documentElement.classList.contains("dark") || window.matchMedia("(prefers-color-scheme: dark)").matches);
      setLowPower(!supportsWebGL());
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!root.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "120px" });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const progress = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
  const skills = useMemo(() => concepts.filter((item) => item.mastery !== "Insufficient evidence").slice(0, 12), [concepts]);
  const use3d = view === "3d" && !prefersReducedMotion && !lowPower && typeof window !== "undefined";

  return (
    <section ref={root} className="overflow-hidden rounded-xl border border-light-outline-subtle bg-light-surface shadow-sm" aria-labelledby="progress-visual-title">
      <header className="flex flex-col gap-3 border-b border-light-outline-subtle px-gutter-lg py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="progress-visual-title" className="font-title text-title-lg text-light-on-surface">Your verified progress</h2>
          <p className="font-body text-body-sm text-light-on-surface-subtle">Completed assessments and demonstrated concepts, based on your records.</p>
        </div>
        <div className="flex items-center gap-1 rounded border border-light-outline-subtle bg-light-surface-subtle p-1" aria-label="Visualization style">
          <button type="button" aria-pressed={view === "3d"} onClick={() => setView("3d")} className={`rounded px-3 py-1.5 font-label text-label-sm ${view === "3d" ? "bg-light-surface text-light-primary shadow-sm" : "text-light-on-surface-muted"}`}>3D view</button>
          <button type="button" aria-pressed={view === "2d"} onClick={() => setView("2d")} className={`rounded px-3 py-1.5 font-label text-label-sm ${view === "2d" ? "bg-light-surface text-light-primary shadow-sm" : "text-light-on-surface-muted"}`}>2D view</button>
        </div>
      </header>
      <div className="grid grid-cols-1 items-center gap-4 p-gutter-lg lg:grid-cols-[minmax(220px,0.85fr)_minmax(0,1.3fr)]">
        <div className="relative h-64 overflow-hidden rounded-lg bg-light-surface-subtle" aria-label={total > 0 ? `${completed} of ${total} assessments completed` : "No published assessments yet"}>
          {use3d ? (
            <Suspense fallback={<div className="grid h-full place-items-center text-light-on-surface-muted">Preparing 3D view…</div>}>
              <Canvas frameloop={visible ? "always" : "never"} dpr={[1, 1.5]} camera={{ position: [0, 0, 5.5], fov: 42 }} gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.08 }}>
                <Scene progress={progress} skills={skills.slice(0, 8)} dark={dark} onSkill={setSelected} />
              </Canvas>
            </Suspense>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <div className="grid h-32 w-32 place-items-center rounded-full border-[10px] border-light-outline-subtle" style={{ background: `conic-gradient(#635bff ${progress * 360}deg, transparent 0deg)` }}>
                <div className="grid h-24 w-24 place-items-center rounded-full bg-light-surface-subtle font-headline text-headline-md text-light-on-surface">{total > 0 ? `${Math.round(progress * 100)}%` : "—"}</div>
              </div>
              <span className="font-body text-body-sm text-light-on-surface-muted">{prefersReducedMotion ? "Static view for reduced motion" : lowPower ? "2D view for this device" : "2D progress view"}</span>
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-3 text-center">
            <span className="rounded-full border border-light-outline-subtle bg-light-surface/90 px-3 py-1 font-label text-label-md text-light-on-surface shadow-sm">
              {total > 0 ? `${completed} / ${total} complete · ${Math.round(progress * 100)}%` : "No published assessments"}
            </span>
          </div>
          {selected && use3d && <div className="pointer-events-none absolute left-3 top-3 rounded border border-light-outline-subtle bg-light-surface/95 px-3 py-2 shadow-sm"><strong className="block font-title text-title-md text-light-on-surface">{selected.concept}</strong><span className="font-body text-body-sm text-light-on-surface-muted">{selected.mastery} · {selected.evidence_sources.join(", ")}</span></div>}
        </div>
        <div className="min-w-0">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="font-title text-title-md text-light-on-surface">Demonstrated concepts</h3>
              <p className="font-body text-body-sm text-light-on-surface-subtle">Only concepts with viva evidence are shown.</p>
            </div>
            <span className="shrink-0 rounded-full bg-success-tint px-2.5 py-1 font-label text-label-sm text-light-tertiary">{skills.length} evidenced</span>
          </div>
          {skills.length ? <SkillFallback skills={skills} /> : <p className="rounded bg-light-surface-subtle p-4 font-body text-body-sm text-light-on-surface-muted">No verified concept evidence yet. Complete an assessment viva to build this view.</p>}
          {skills.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1" aria-label="Mastery category legend">
              {(["Strong", "Developing", "Needs improvement"] as MasteryLevel[]).map((level) => (
                <span key={level} className="inline-flex items-center gap-1.5 font-body text-body-sm text-light-on-surface-subtle">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: masteryColor[level] }} />{level}
                </span>
              ))}
            </div>
          )}
          <p className="mt-3 font-body text-body-sm text-light-on-surface-subtle">Bar height encodes the recorded mastery category. Concepts marked “insufficient evidence” are omitted instead of being scored.</p>
        </div>
      </div>
    </section>
  );
}

function PerformanceBars({ records, onSelect }: { records: AssessmentActivityItem[]; onSelect: (item: AssessmentActivityItem | null) => void }) {
  const marks = records.filter((item) => item.provisional_mark != null).slice(-10);
  return (
    <group position={[-3.55, -1.25, 0]}>
      {marks.map((item, index) => {
        const height = Math.max(0.08, Math.min(100, item.provisional_mark || 0) / 100 * 2.1);
        const x = marks.length === 1 ? 3.55 : index * (7.1 / (marks.length - 1));
        const color = item.reviewed ? "#35cbb7" : "#7068ff";
        return (
          <group key={item.submission_id} position={[x, 0, 0]}>
            <mesh position={[0, height / 2, 0]} onPointerOver={(event) => { event.stopPropagation(); onSelect(item); document.body.style.cursor = "pointer"; }} onPointerOut={() => { onSelect(null); document.body.style.cursor = "auto"; }}>
              <boxGeometry args={[0.36, height, 0.36]} />
              <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.18} roughness={0.35} metalness={0.2} />
            </mesh>
            <mesh position={[0, 0.02, 0]}>
              <cylinderGeometry args={[0.24, 0.24, 0.04, 12]} />
              <meshStandardMaterial color="#8992a7" metalness={0.4} roughness={0.4} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

export function AssessmentPerformanceChart({ activity }: { activity: AssessmentActivityItem[] }) {
  const prefersReducedMotion = useReducedMotion();
  const [view, setView] = useState<"3d" | "2d">("3d");
  const [lowPower, setLowPower] = useState(true);
  const [selected, setSelected] = useState<AssessmentActivityItem | null>(null);
  const [visible, setVisible] = useState(false);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    setLowPower(!supportsWebGL());
    if (!root.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "120px" });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const records = useMemo(() => [...activity].filter((item) => item.provisional_mark != null).sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at)).slice(-10), [activity]);
  const use3d = view === "3d" && !prefersReducedMotion && !lowPower;
  return (
    <section ref={root} className="overflow-hidden rounded-xl border border-light-outline-subtle bg-light-surface shadow-sm" aria-labelledby="assessment-performance-title">
      <header className="flex flex-col gap-2 border-b border-light-outline-subtle px-gutter-lg py-4 sm:flex-row sm:items-center sm:justify-between">
        <div><h2 id="assessment-performance-title" className="font-title text-title-lg text-light-on-surface">Assessment performance over time</h2><p className="font-body text-body-sm text-light-on-surface-subtle">Recorded provisional marks by submission date. Teal marks have been faculty reviewed.</p></div>
        <div className="flex gap-1 rounded border border-light-outline-subtle bg-light-surface-subtle p-1"><button type="button" aria-pressed={view === "3d"} onClick={() => setView("3d")} className={`rounded px-3 py-1.5 font-label text-label-sm ${view === "3d" ? "bg-light-surface text-light-primary shadow-sm" : "text-light-on-surface-muted"}`}>3D view</button><button type="button" aria-pressed={view === "2d"} onClick={() => setView("2d")} className={`rounded px-3 py-1.5 font-label text-label-sm ${view === "2d" ? "bg-light-surface text-light-primary shadow-sm" : "text-light-on-surface-muted"}`}>2D view</button></div>
      </header>
      {records.length === 0 ? <p className="p-gutter-lg font-body text-body-sm text-light-on-surface-muted">No provisional marks are available yet. The chart will use marks returned by your assessment records.</p> : (
        <>
          {use3d && <div className="relative h-72 bg-light-surface-subtle"><Canvas frameloop={visible ? "always" : "never"} dpr={[1, 1.5]} camera={{ position: [0, 0, 7.8], fov: 42 }} gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.08 }}><hemisphereLight args={["#eef3ff", "#252b42", 1.1]} /><directionalLight position={[2, 5, 4]} color="#fff2dc" intensity={1.8} /><directionalLight position={[-3, 2, -2]} color="#635bff" intensity={0.85} /><PerformanceBars records={records} onSelect={setSelected} /><OrbitControls enablePan={false} minDistance={6} maxDistance={10} rotateSpeed={0.4} enableDamping dampingFactor={0.08} /></Canvas>{selected && <div className="absolute left-3 top-3 rounded border border-light-outline-subtle bg-light-surface/95 px-3 py-2 shadow-sm"><strong className="block max-w-64 truncate font-title text-title-md text-light-on-surface">{selected.assessment_title || selected.original_filename || "Assessment"}</strong><span className="font-body text-body-sm text-light-on-surface-muted">{selected.provisional_mark}/100 · {selected.reviewed ? "Faculty reviewed" : "Awaiting review"}</span></div>}</div>}
          <ol className="grid grid-cols-1 gap-2 p-gutter-lg sm:grid-cols-2 lg:grid-cols-3" aria-label="Assessment marks in chronological order">{records.map((item) => <li key={item.submission_id} className="rounded border border-light-outline-subtle p-3"><div className="flex items-start justify-between gap-3"><span className="min-w-0 truncate font-title text-title-md text-light-on-surface">{item.assessment_title || item.original_filename || "Assessment"}</span><span className="shrink-0 font-mono text-mono-md tabular-nums text-light-on-surface">{item.provisional_mark}/100</span></div><div className="mt-1 flex justify-between gap-2 font-body text-body-sm text-light-on-surface-subtle"><time dateTime={item.submitted_at}>{new Date(item.submitted_at.endsWith("Z") || /[+-]\d{2}:?\d{2}$/.test(item.submitted_at) ? item.submitted_at : `${item.submitted_at}Z`).toLocaleDateString()}</time><span>{item.reviewed ? "Faculty reviewed" : "Provisional"}</span></div></li>)}</ol>
        </>
      )}
      {prefersReducedMotion && <p className="px-gutter-lg pb-4 font-body text-body-sm text-light-on-surface-subtle">Your reduced-motion preference is active, so this chart is shown as a static 2D list.</p>}
    </section>
  );
}

export function AchievementMilestones({ verifiedCount }: { verifiedCount: number }) {
  const prefersReducedMotion = useReducedMotion();
  const root = useRef<HTMLElement>(null);
  const previousVerifiedCount = useRef(verifiedCount);
  const milestones = [1, 3, 5, 10];
  const unlocked = milestones.filter((target) => verifiedCount >= target).length;
  const [lowPower, setLowPower] = useState(true);
  const [visible, setVisible] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  useEffect(() => {
    if (verifiedCount > previousVerifiedCount.current && milestones.some((target) => previousVerifiedCount.current < target && verifiedCount >= target)) {
      setCelebrating(true);
      const timer = window.setTimeout(() => setCelebrating(false), 1800);
      previousVerifiedCount.current = verifiedCount;
      return () => window.clearTimeout(timer);
    }
    previousVerifiedCount.current = verifiedCount;
  }, [verifiedCount]);
  useEffect(() => {
    setLowPower(!supportsWebGL());
    if (!root.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "120px" });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  const show3d = !prefersReducedMotion && !lowPower;
  return (
    <section ref={root} className="overflow-hidden rounded-xl border border-light-outline-subtle bg-light-surface shadow-sm" aria-labelledby="achievement-milestones-title">
      <header className="px-gutter-lg py-4">
        <h2 id="achievement-milestones-title" className="font-title text-title-lg text-light-on-surface">Verified milestones</h2>
        <p className="font-body text-body-sm text-light-on-surface-subtle">Unlocked only by faculty-approved or overridden assessment results.</p>
      </header>
      <div className="grid grid-cols-2 gap-gutter-md border-t border-light-outline-subtle p-gutter-lg sm:grid-cols-4">
        {show3d && (
          <div className="col-span-2 hidden h-32 sm:col-span-4 sm:block" aria-hidden="true">
            <Canvas frameloop={visible ? "always" : "never"} dpr={[1, 1.5]} camera={{ position: [0, 0, 7.6], fov: 45 }} gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.08 }}>
              <hemisphereLight args={["#fff7e6", "#23283d", 1.15]} />
              <directionalLight position={[3, 5, 4]} intensity={2.0} color="#ffe9be" />
              <directionalLight position={[-3, 2, -2]} intensity={0.8} color="#8f88ff" />
              <MilestoneTrophies verifiedCount={verifiedCount} />
              {celebrating && <Sparkles count={36} scale={[7, 2.8, 1.4]} size={2.6} speed={0.7} color="#ffd46e" />}
            </Canvas>
          </div>
        )}
        {milestones.map((target, index) => {
          const isUnlocked = verifiedCount >= target;
          return (
            <article key={target} className="flex flex-col items-center gap-2 rounded-lg bg-light-surface-subtle p-3 text-center">
              <div className="relative h-16 w-full sm:hidden" aria-hidden="true">
                <div className={`grid h-full place-items-center text-4xl ${isUnlocked ? "text-amber-500" : "text-light-on-surface-subtle"}`}>🏆</div>
              </div>
              <span className="font-title text-title-md text-light-on-surface">{target} verified {target === 1 ? "result" : "results"}</span>
              <span className={`font-label text-label-sm ${isUnlocked ? "text-light-tertiary" : "text-light-on-surface-muted"}`}>{isUnlocked ? "Unlocked" : `${Math.max(0, target - verifiedCount)} to go`}</span>
            </article>
          );
        })}
      </div>
      <p className="px-gutter-lg pb-4 font-body text-body-sm text-light-on-surface-subtle">{verifiedCount} faculty-confirmed {verifiedCount === 1 ? "result" : "results"} recorded.</p>
    </section>
  );
}
