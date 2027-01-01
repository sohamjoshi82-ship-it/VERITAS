import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export type StageId = "overview" | "ast" | "viva" | "sandbox" | "evidence";
export type MaterialFinish = "slate" | "brass" | "obsidian";
export type StudioTheme = "dark" | "light";

export interface StageMeta {
  id: Exclude<StageId, "overview">;
  label: string;
  shortLabel: string;
  accent: string;
  summary: string;
  metrics: string[];
  cameraPos: [number, number, number];
  cameraTarget: [number, number, number];
}

export const STAGE_METADATA: Record<Exclude<StageId, "overview">, StageMeta> = {
  ast: {
    id: "ast",
    label: "AST Structural Parser",
    shortLabel: "AST Parser",
    accent: "#14B8A6",
    summary:
      "Parses submitted source code into an abstract syntax tree to map functions, loops, recursion depth, complexity branches, and edge-case guards.",
    metrics: ["Node graph extraction", "Cyclomatic branch mapping", "Pattern fingerprinting"],
    cameraPos: [-3.9, 2.35, 3.3],
    cameraTarget: [-1.45, 0.95, 1.05],
  },
  viva: {
    id: "viva",
    label: "Code-Grounded AI Viva",
    shortLabel: "AI Viva",
    accent: "#3478F6",
    summary:
      "Generates targeted follow-up questions anchored directly to lines inside the student submission, testing reasoning, invariants, and trade-offs.",
    metrics: ["Line-anchored prompts", "Adaptive follow-up depth", "Rubric reasoning capture"],
    cameraPos: [3.9, 2.45, 3.25],
    cameraTarget: [1.45, 1.0, 1.05],
  },
  sandbox: {
    id: "sandbox",
    label: "Isolated Practical Sandbox",
    shortLabel: "Sandbox",
    accent: "#F59E0B",
    summary:
      "Executes live modification tasks and boundary-condition test suites inside a constrained runtime to confirm hands-on debugging mastery.",
    metrics: ["Timeout & memory guards", "Hidden boundary assertions", "Runtime trace capture"],
    cameraPos: [3.85, 2.55, -3.35],
    cameraTarget: [1.45, 1.0, -1.05],
  },
  evidence: {
    id: "evidence",
    label: "Rubric Evidence Seal",
    shortLabel: "Evidence",
    accent: "#635BFF",
    summary:
      "Synthesizes AST structure, viva transcripts, and practical outputs into a faculty-reviewable dossier. Scores remain provisional until approved.",
    metrics: ["Traceable evidence links", "Confidence calibration", "Human-in-the-loop sign-off"],
    cameraPos: [-3.85, 2.55, -3.35],
    cameraTarget: [-1.45, 1.02, -1.05],
  },
};

export const OVERVIEW_CAMERA = {
  position: [4.65, 3.05, 5.1] as [number, number, number],
  target: [0, 1.15, 0] as [number, number, number],
};

export const FINISH_PRESETS: Record<
  MaterialFinish,
  {
    label: string;
    swatch: string;
    plinthColor: number;
    plinthRoughness: number;
    plinthMetalness: number;
    metalColor: number;
    metalRoughness: number;
    metalMetalness: number;
    ringAccent: number;
    trimColor: number;
  }
> = {
  slate: {
    label: "Studio Slate",
    swatch: "#4B556B",
    plinthColor: 0x262c3f,
    plinthRoughness: 0.72,
    plinthMetalness: 0.16,
    metalColor: 0xc2cbd9,
    metalRoughness: 0.26,
    metalMetalness: 0.88,
    ringAccent: 0x635bff,
    trimColor: 0x3b445c,
  },
  brass: {
    label: "Brushed Brass",
    swatch: "#C69D52",
    plinthColor: 0x24201c,
    plinthRoughness: 0.76,
    plinthMetalness: 0.14,
    metalColor: 0xd1ad69,
    metalRoughness: 0.28,
    metalMetalness: 0.9,
    ringAccent: 0x14b8a6,
    trimColor: 0x5c4c34,
  },
  obsidian: {
    label: "Obsidian Cobalt",
    swatch: "#2A3E78",
    plinthColor: 0x141824,
    plinthRoughness: 0.68,
    plinthMetalness: 0.22,
    metalColor: 0x6c8fe8,
    metalRoughness: 0.22,
    metalMetalness: 0.86,
    ringAccent: 0x3478f6,
    trimColor: 0x283559,
  },
};

export interface ProceduralTextures {
  brushedBump: THREE.CanvasTexture;
  brushedRoughness: THREE.CanvasTexture;
  slateAlbedo: THREE.CanvasTexture;
  slateRoughness: THREE.CanvasTexture;
  dialPlate: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  dispose: () => void;
}

export function detectSoftwareWebGL(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return false;
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(renderer);
  } catch {
    return false;
  }
}

export function hasWebGLSupport(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    const ok = Boolean(gl);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

export function createStudioRenderer(
  container: HTMLElement,
  options?: { alpha?: boolean; preserveDrawingBuffer?: boolean }
): { renderer: THREE.WebGLRenderer; isSoftwareGl: boolean } {
  const probeCanvas = document.createElement("canvas");
  const probeCtx = probeCanvas.getContext("webgl2") || probeCanvas.getContext("webgl");
  const isSoftwareGl = detectSoftwareWebGL(probeCtx);
  probeCtx?.getExtension("WEBGL_lose_context")?.loseContext();

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    alpha: options?.alpha ?? false,
    powerPreference: isSoftwareGl ? "default" : "high-performance",
    preserveDrawingBuffer: options?.preserveDrawingBuffer ?? false,
  });

  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(
    Math.max(1, container.clientWidth),
    Math.max(1, container.clientHeight),
    false
  );
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = !isSoftwareGl;
  if (!isSoftwareGl) {
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }

  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  container.appendChild(renderer.domElement);

  return { renderer, isSoftwareGl };
}

export function createStudioEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene
): { envRT: THREE.WebGLRenderTarget; dispose: () => void } {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();
  const envRT = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envRT.texture;
  roomEnv.dispose();
  pmrem.dispose();
  return {
    envRT,
    dispose: () => {
      if (scene.environment === envRT.texture) scene.environment = null;
      envRT.dispose();
    },
  };
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  return [canvas, ctx];
}

export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextures {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);

  // 1. Brushed metal bump & roughness maps (linear color space)
  const [brushedCanvas, bCtx] = makeCanvas(512, 512);
  bCtx.fillStyle = "#808080";
  bCtx.fillRect(0, 0, 512, 512);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < 512; y++) {
    const shade = Math.floor(110 + rand() * 38);
    bCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    bCtx.fillRect(0, y, 512, 1);
  }
  for (let i = 0; i < 650; i++) {
    const x = Math.floor(rand() * 512);
    const y = Math.floor(rand() * 512);
    const len = 30 + Math.floor(rand() * 140);
    const alpha = 0.06 + rand() * 0.14;
    bCtx.fillStyle = rand() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    bCtx.fillRect(x, y, len, 1);
  }
  const brushedBump = new THREE.CanvasTexture(brushedCanvas);
  brushedBump.wrapS = brushedBump.wrapT = THREE.RepeatWrapping;
  brushedBump.repeat.set(2, 1);
  brushedBump.anisotropy = maxAniso;

  const brushedRoughness = new THREE.CanvasTexture(brushedCanvas);
  brushedRoughness.wrapS = brushedRoughness.wrapT = THREE.RepeatWrapping;
  brushedRoughness.repeat.set(2, 1);
  brushedRoughness.anisotropy = maxAniso;

  // 2. Architectural slate grid albedo & roughness map
  const [slateCanvas, sCtx] = makeCanvas(512, 512);
  sCtx.fillStyle = "#2b3145";
  sCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 3200; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 1 + rand() * 2.5;
    sCtx.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.06)";
    sCtx.fillRect(x, y, r, r);
  }
  sCtx.strokeStyle = "rgba(130, 148, 195, 0.18)";
  sCtx.lineWidth = 2;
  for (let g = 0; g <= 512; g += 128) {
    sCtx.beginPath();
    sCtx.moveTo(g, 0);
    sCtx.lineTo(g, 512);
    sCtx.stroke();
    sCtx.beginPath();
    sCtx.moveTo(0, g);
    sCtx.lineTo(512, g);
    sCtx.stroke();
  }
  const slateAlbedo = new THREE.CanvasTexture(slateCanvas);
  slateAlbedo.colorSpace = THREE.SRGBColorSpace;
  slateAlbedo.wrapS = slateAlbedo.wrapT = THREE.RepeatWrapping;
  slateAlbedo.repeat.set(2, 2);
  slateAlbedo.anisotropy = maxAniso;

  const [slateRCanvas, srCtx] = makeCanvas(256, 256);
  srCtx.fillStyle = "#c0c0c0";
  srCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1600; i++) {
    const v = 165 + Math.floor(rand() * 50);
    srCtx.fillStyle = `rgb(${v},${v},${v})`;
    srCtx.fillRect(rand() * 256, rand() * 256, 2, 2);
  }
  const slateRoughness = new THREE.CanvasTexture(slateRCanvas);
  slateRoughness.wrapS = slateRoughness.wrapT = THREE.RepeatWrapping;
  slateRoughness.repeat.set(2, 2);

  // 3. Precision reticle dial plate (for plinth top face)
  const [dialCanvas, dCtx] = makeCanvas(512, 512);
  dCtx.clearRect(0, 0, 512, 512);
  const cx = 256;
  const cy = 256;
  const bgGrad = dCtx.createRadialGradient(cx, cy, 24, cx, cy, 250);
  bgGrad.addColorStop(0, "rgba(22, 27, 42, 0.96)");
  bgGrad.addColorStop(0.7, "rgba(31, 38, 56, 0.98)");
  bgGrad.addColorStop(1, "rgba(20, 24, 36, 1)");
  dCtx.fillStyle = bgGrad;
  dCtx.beginPath();
  dCtx.arc(cx, cy, 252, 0, Math.PI * 2);
  dCtx.fill();

  dCtx.strokeStyle = "rgba(130, 146, 200, 0.35)";
  dCtx.lineWidth = 2;
  [84, 142, 198, 236].forEach((r) => {
    dCtx.beginPath();
    dCtx.arc(cx, cy, r, 0, Math.PI * 2);
    dCtx.stroke();
  });

  // Degree ticks
  for (let i = 0; i < 72; i++) {
    const ang = (i / 72) * Math.PI * 2;
    const isMajor = i % 6 === 0;
    const r0 = isMajor ? 204 : 216;
    const r1 = 232;
    dCtx.strokeStyle = isMajor ? "rgba(79, 219, 200, 0.78)" : "rgba(150, 168, 220, 0.38)";
    dCtx.lineWidth = isMajor ? 2.6 : 1.3;
    dCtx.beginPath();
    dCtx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
    dCtx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
    dCtx.stroke();
  }

  // Crosshair axes
  dCtx.strokeStyle = "rgba(99, 91, 255, 0.45)";
  dCtx.lineWidth = 2;
  dCtx.beginPath();
  dCtx.moveTo(cx - 196, cy);
  dCtx.lineTo(cx + 196, cy);
  dCtx.moveTo(cx, cy - 196);
  dCtx.lineTo(cx, cy + 196);
  dCtx.stroke();

  const dialPlate = new THREE.CanvasTexture(dialCanvas);
  dialPlate.colorSpace = THREE.SRGBColorSpace;
  dialPlate.anisotropy = maxAniso;

  // 4. Soft radial contact shadow
  const [shadowCanvas, shCtx] = makeCanvas(256, 256);
  const shGrad = shCtx.createRadialGradient(128, 128, 14, 128, 128, 124);
  shGrad.addColorStop(0, "rgba(6, 9, 18, 0.56)");
  shGrad.addColorStop(0.55, "rgba(6, 9, 18, 0.24)");
  shGrad.addColorStop(1, "rgba(6, 9, 18, 0.0)");
  shCtx.fillStyle = shGrad;
  shCtx.fillRect(0, 0, 256, 256);
  const contactShadow = new THREE.CanvasTexture(shadowCanvas);

  return {
    brushedBump,
    brushedRoughness,
    slateAlbedo,
    slateRoughness,
    dialPlate,
    contactShadow,
    dispose: () => {
      brushedBump.dispose();
      brushedRoughness.dispose();
      slateAlbedo.dispose();
      slateRoughness.dispose();
      dialPlate.dispose();
      contactShadow.dispose();
    },
  };
}

interface ExplodablePart {
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  explodeOffset: THREE.Vector3;
}

interface ConduitPacket {
  curve: THREE.CatmullRomCurve3;
  offset: number;
  speed: number;
  color: THREE.Color;
}

export interface VerificationCoreRig {
  root: THREE.Group;
  outerRing: THREE.Group;
  innerRing: THREE.Group;
  crystalGroup: THREE.Group;
  stageGroups: Record<Exclude<StageId, "overview">, THREE.Group>;
  stageHitTargets: THREE.Object3D[];
  applyFinish: (finish: MaterialFinish) => void;
  setActiveStage: (stage: StageId) => void;
  update: (elapsed: number, delta: number, explodeTarget: number, activeStage: StageId) => void;
  dispose: () => void;
}

function createOctagonShape(radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

export function buildVerificationCoreGroup(
  textures: ProceduralTextures,
  options?: { isSoftwareGl?: boolean; initialFinish?: MaterialFinish }
): VerificationCoreRig {
  const isSoftwareGl = options?.isSoftwareGl ?? false;
  const finish = FINISH_PRESETS[options?.initialFinish ?? "slate"];

  const root = new THREE.Group();
  root.name = "veritas_verification_core";

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Shared PBR materials with clear roughness/metalness separation (delta >= 0.25)
  const plinthMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: finish.plinthColor,
      map: textures.slateAlbedo,
      roughnessMap: textures.slateRoughness,
      roughness: finish.plinthRoughness,
      metalness: finish.plinthMetalness,
    })
  );

  const trimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: finish.trimColor,
      roughness: 0.62,
      metalness: 0.3,
    })
  );

  const metalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: finish.metalColor,
      bumpMap: textures.brushedBump,
      bumpScale: 0.015,
      roughnessMap: textures.brushedRoughness,
      roughness: finish.metalRoughness,
      metalness: finish.metalMetalness,
    })
  );

  const ringAccentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: finish.ringAccent,
      emissive: finish.ringAccent,
      emissiveIntensity: 0.32,
      roughness: 0.28,
      metalness: 0.65,
    })
  );

  const dialMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: textures.dialPlate,
      roughness: 0.56,
      metalness: 0.25,
    })
  );

  const glassCoreMat = isSoftwareGl
    ? trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x7df5e6,
          emissive: 0x165e5d,
          emissiveIntensity: 0.45,
          roughness: 0.14,
          metalness: 0.18,
          transparent: true,
          opacity: 0.86,
        })
      )
    : trackMat(
        new THREE.MeshPhysicalMaterial({
          color: 0xbafaf2,
          emissive: 0x14b8a6,
          emissiveIntensity: 0.16,
          roughness: 0.08,
          metalness: 0.05,
          transmission: 0.78,
          thickness: 1.1,
          ior: 1.52,
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
        })
      );

  const innerCoreMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b74ff,
      emissive: 0x4b42f5,
      emissiveIntensity: 1.15,
      roughness: 0.22,
      metalness: 0.4,
    })
  );

  const enableShadows = (mesh: THREE.Mesh, cast = true, receive = true) => {
    if (!isSoftwareGl) {
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
    }
  };

  const explodables: ExplodablePart[] = [];
  const registerExplode = (object: THREE.Object3D, offset: [number, number, number]) => {
    explodables.push({
      object,
      basePos: object.position.clone(),
      explodeOffset: new THREE.Vector3(offset[0], offset[1], offset[2]),
    });
  };

  // === 1. Grounded Octagonal Plinth (bottom flush at y = 0) ===
  const plinthGroup = new THREE.Group();
  plinthGroup.name = "plinth_base";
  const lowerShape = createOctagonShape(2.68);
  const lowerGeo = trackGeo(
    new THREE.ExtrudeGeometry(lowerShape, {
      depth: 0.18,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.05,
      bevelSegments: 3,
    })
  );
  lowerGeo.rotateX(-Math.PI / 2);
  lowerGeo.computeBoundingBox();
  const lowerMinY = lowerGeo.boundingBox!.min.y;
  const lowerMesh = new THREE.Mesh(lowerGeo, plinthMat);
  lowerMesh.position.y = -lowerMinY; // exact grounding at y = 0
  enableShadows(lowerMesh, true, true);
  plinthGroup.add(lowerMesh);

  // Upper chamfered plinth deck
  const upperShape = createOctagonShape(2.26);
  const upperGeo = trackGeo(
    new THREE.ExtrudeGeometry(upperShape, {
      depth: 0.13,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.035,
      bevelSegments: 2,
    })
  );
  upperGeo.rotateX(-Math.PI / 2);
  const upperMesh = new THREE.Mesh(upperGeo, trimMat);
  upperMesh.position.y = 0.25;
  enableShadows(upperMesh, true, true);
  plinthGroup.add(upperMesh);

  // Brushed metal collar bevel around deck
  const collarRingGeo = trackGeo(new THREE.TorusGeometry(2.14, 0.038, 14, 64));
  collarRingGeo.rotateX(Math.PI / 2);
  const collarRing = new THREE.Mesh(collarRingGeo, metalMat);
  collarRing.position.y = 0.41;
  enableShadows(collarRing, true, true);
  plinthGroup.add(collarRing);

  // Dial reticle top plate
  const dialGeo = trackGeo(new THREE.CylinderGeometry(1.94, 1.98, 0.03, 64));
  const dialMesh = new THREE.Mesh(dialGeo, dialMat);
  dialMesh.position.y = 0.42;
  enableShadows(dialMesh, false, true);
  plinthGroup.add(dialMesh);

  // Instanced corner fasteners (8 outer bolts + 16 inner ring rivets = 24 instances)
  const boltGeo = trackGeo(new THREE.CylinderGeometry(0.042, 0.042, 0.055, 6));
  const boltInst = new THREE.InstancedMesh(boltGeo, metalMat, 24);
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3(1, 1, 1);
  const tmpP = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    tmpP.set(Math.cos(a) * 2.48, 0.26, Math.sin(a) * 2.48);
    tmpS.set(1.15, 1.15, 1.15);
    tmpM.compose(tmpP, tmpQ, tmpS);
    boltInst.setMatrixAt(i, tmpM);
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    tmpP.set(Math.cos(a) * 2.04, 0.435, Math.sin(a) * 2.04);
    tmpS.set(0.68, 0.65, 0.68);
    tmpM.compose(tmpP, tmpQ, tmpS);
    boltInst.setMatrixAt(8 + i, tmpM);
  }
  boltInst.instanceMatrix.needsUpdate = true;
  boltInst.computeBoundingSphere();
  enableShadows(boltInst as unknown as THREE.Mesh, false, true);
  plinthGroup.add(boltInst);

  root.add(plinthGroup);

  // === 2. Central Optical Verifier Spindle (LatheGeometry) ===
  const spindleGroup = new THREE.Group();
  spindleGroup.name = "central_spindle";
  const lathePts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.64, 0),
    new THREE.Vector2(0.64, 0.08),
    new THREE.Vector2(0.48, 0.16),
    new THREE.Vector2(0.32, 0.26),
    new THREE.Vector2(0.26, 0.42),
    new THREE.Vector2(0.44, 0.56),
    new THREE.Vector2(0.44, 0.62),
    new THREE.Vector2(0.24, 0.7),
    new THREE.Vector2(0.01, 0.72),
  ];
  const spindleGeo = trackGeo(new THREE.LatheGeometry(lathePts, 40));
  const spindleMesh = new THREE.Mesh(spindleGeo, metalMat);
  spindleMesh.position.y = 0.43;
  enableShadows(spindleMesh, true, true);
  spindleGroup.add(spindleMesh);

  // Lower luminous ring collar
  const spindleGlowGeo = trackGeo(new THREE.TorusGeometry(0.47, 0.022, 12, 48));
  spindleGlowGeo.rotateX(Math.PI / 2);
  const spindleGlow = new THREE.Mesh(spindleGlowGeo, ringAccentMat);
  spindleGlow.position.y = 0.99;
  spindleGroup.add(spindleGlow);
  root.add(spindleGroup);
  registerExplode(spindleGroup, [0, 0.22, 0]);

  // === 3. Central Faceted Truth Crystal + Inner Lattice Core ===
  const crystalGroup = new THREE.Group();
  crystalGroup.name = "truth_crystal";
  crystalGroup.position.set(0, 1.88, 0);

  const outerCrystalGeo = trackGeo(new THREE.OctahedronGeometry(0.56, 0));
  outerCrystalGeo.scale(0.84, 1.24, 0.84);
  const outerCrystal = new THREE.Mesh(outerCrystalGeo, glassCoreMat);
  enableShadows(outerCrystal, true, false);
  crystalGroup.add(outerCrystal);

  const innerCrystalGeo = trackGeo(new THREE.OctahedronGeometry(0.25, 0));
  innerCrystalGeo.scale(0.9, 1.15, 0.9);
  const innerCrystal = new THREE.Mesh(innerCrystalGeo, innerCoreMat);
  crystalGroup.add(innerCrystal);

  // Crisp metallic meridian frame hugging the crystal
  const frameRingGeo = trackGeo(new THREE.TorusGeometry(0.66, 0.016, 10, 48));
  const frameMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe6edf8, metalness: 0.92, roughness: 0.18 })
  );
  const frameA = new THREE.Mesh(frameRingGeo, frameMat);
  const frameB = new THREE.Mesh(frameRingGeo, frameMat);
  frameB.rotation.y = Math.PI / 2;
  crystalGroup.add(frameA, frameB);

  root.add(crystalGroup);
  registerExplode(crystalGroup, [0, 0.72, 0]);

  // === 4. Concentric Caliper Gimbal Rings ===
  const outerRing = new THREE.Group();
  outerRing.name = "outer_gimbal";
  outerRing.position.set(0, 1.88, 0);
  const gOutGeo = trackGeo(new THREE.TorusGeometry(1.18, 0.032, 16, 72));
  const gOutMesh = new THREE.Mesh(gOutGeo, metalMat);
  gOutMesh.rotation.x = Math.PI / 2.25;
  enableShadows(gOutMesh, true, true);
  outerRing.add(gOutMesh);

  // Caliper lugs around outer ring
  const lugGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.12, 0.14));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const lug = new THREE.Mesh(lugGeo, trimMat);
    lug.position.set(Math.cos(a) * 1.18, Math.sin(a) * 0.21, Math.sin(a) * 1.16);
    lug.lookAt(0, 0, 0);
    outerRing.add(lug);
  }
  root.add(outerRing);
  registerExplode(outerRing, [0, 0.48, 0]);

  const innerRing = new THREE.Group();
  innerRing.name = "inner_gimbal";
  innerRing.position.set(0, 1.88, 0);
  const gInGeo = trackGeo(new THREE.TorusGeometry(0.92, 0.022, 14, 64));
  const gInMesh = new THREE.Mesh(gInGeo, ringAccentMat);
  gInMesh.rotation.x = -Math.PI / 3.1;
  gInMesh.rotation.z = Math.PI / 5;
  innerRing.add(gInMesh);
  root.add(innerRing);
  registerExplode(innerRing, [0, 0.62, 0]);

  // === 5. Four Distinct Stage Towers & Data Conduits ===
  const stageGroups = {} as Record<Exclude<StageId, "overview">, THREE.Group>;
  const stageHitTargets: THREE.Object3D[] = [];
  const stageMaterials: Record<Exclude<StageId, "overview">, THREE.MeshStandardMaterial> = {} as Record<
    Exclude<StageId, "overview">,
    THREE.MeshStandardMaterial
  >;
  const conduitCurves: { id: Exclude<StageId, "overview">; curve: THREE.CatmullRomCurve3; color: THREE.Color }[] = [];

  const stageSpecs: {
    id: Exclude<StageId, "overview">;
    pos: [number, number, number];
    color: number;
  }[] = [
    { id: "ast", pos: [-1.42, 0.43, 1.08], color: 0x14b8a6 },
    { id: "viva", pos: [1.42, 0.43, 1.08], color: 0x3478f6 },
    { id: "sandbox", pos: [1.42, 0.43, -1.08], color: 0xf59e0b },
    { id: "evidence", pos: [-1.42, 0.43, -1.08], color: 0x635bff },
  ];

  const pedGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.14, 8));
  const pedCapGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.27, 0.04, 16));
  const hitGeo = trackGeo(new THREE.CylinderGeometry(0.46, 0.46, 1.38, 10));
  const hitMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));

  stageSpecs.forEach((spec) => {
    const group = new THREE.Group();
    group.name = `stage_${spec.id}`;
    group.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);

    const accentMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.color,
        emissive: spec.color,
        emissiveIntensity: 0.42,
        roughness: 0.24,
        metalness: 0.45,
      })
    );
    stageMaterials[spec.id] = accentMat;

    // Grounded sub-pedestal
    const ped = new THREE.Mesh(pedGeo, trimMat);
    ped.position.y = 0.07;
    enableShadows(ped, true, true);
    group.add(ped);

    const cap = new THREE.Mesh(pedCapGeo, metalMat);
    cap.position.y = 0.16;
    enableShadows(cap, true, true);
    group.add(cap);

    // Distinct domain geometry per stage
    if (spec.id === "ast") {
      // Branching syntax-tree sculpture
      const trunk = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.035, 0.045, 0.56, 12)), metalMat);
      trunk.position.y = 0.44;
      enableShadows(trunk, true, true);
      group.add(trunk);

      const nodeGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.14, 0.14));
      const rootNode = new THREE.Mesh(nodeGeo, accentMat);
      rootNode.position.set(0, 0.78, 0);
      rootNode.rotation.set(0.35, Math.PI / 4, 0.35);
      enableShadows(rootNode, true, true);
      group.add(rootNode);

      const branchOffsets: [number, number, number][] = [
        [-0.18, 0.54, 0.1],
        [0.18, 0.54, -0.09],
        [0, 0.46, 0.2],
      ];
      branchOffsets.forEach(([bx, by, bz]) => {
        const sub = new THREE.Mesh(trackGeo(new THREE.OctahedronGeometry(0.075, 0)), accentMat);
        sub.position.set(bx, by, bz);
        group.add(sub);

        const dir = new THREE.Vector3(bx, by - 0.78, bz);
        const link = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.015, 0.015, dir.length(), 8)), metalMat);
        link.position.set(bx * 0.5, (by + 0.78) * 0.5, bz * 0.5);
        link.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
        group.add(link);
      });
    } else if (spec.id === "viva") {
      // Acoustic/dialogue transducer tower
      const spine = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.045, 0.06, 0.72, 16)), metalMat);
      spine.position.y = 0.52;
      enableShadows(spine, true, true);
      group.add(spine);

      [0.34, 0.5, 0.66, 0.8].forEach((ry, idx) => {
        const radius = 0.2 - idx * 0.03;
        const ring = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(radius, 0.022, 10, 32)), accentMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = ry;
        group.add(ring);
      });

      const micHead = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.09, 20, 16)), accentMat);
      micHead.position.y = 0.94;
      group.add(micHead);
    } else if (spec.id === "sandbox") {
      // Isolated execution chamber frame + hovering inner core
      const frame = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.38, 0.38, 0.38)),
        trackMat(
          new THREE.MeshStandardMaterial({
            color: 0xd0d7e4,
            metalness: 0.85,
            roughness: 0.28,
            wireframe: true,
          })
        )
      );
      frame.position.y = 0.58;
      group.add(frame);

      const chamberBase = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.06, 0.42)), metalMat);
      chamberBase.position.y = 0.23;
      enableShadows(chamberBase, true, true);
      group.add(chamberBase);

      const chamberTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.42, 0.06, 0.42)), metalMat);
      chamberTop.position.y = 0.84;
      enableShadows(chamberTop, true, true);
      group.add(chamberTop);

      const execCore = new THREE.Mesh(trackGeo(new THREE.DodecahedronGeometry(0.125, 0)), accentMat);
      execCore.position.y = 0.54;
      execCore.name = "sandbox_exec_core";
      group.add(execCore);
    } else {
      // Stepped rubric seal column
      [0.24, 0.19, 0.14].forEach((r, idx) => {
        const tier = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(r * 0.92, r, 0.14, 6)),
          idx === 1 ? metalMat : trimMat
        );
        tier.position.y = 0.25 + idx * 0.15;
        enableShadows(tier, true, true);
        group.add(tier);
      });
      const seal = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.16, 0.16, 0.05, 6)), accentMat);
      seal.rotation.x = Math.PI / 2;
      seal.position.set(0, 0.82, 0);
      enableShadows(seal, true, true);
      group.add(seal);
      const sealHalo = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.22, 0.014, 8, 32)), metalMat);
      sealHalo.position.set(0, 0.82, 0);
      group.add(sealHalo);
    }

    // Glowing halo marker on base
    const baseHalo = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.32, 0.012, 8, 32)), accentMat);
    baseHalo.rotation.x = Math.PI / 2;
    baseHalo.position.y = 0.02;
    group.add(baseHalo);

    // Raycast hit proxy carrying stageId
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.y = 0.6;
    hitMesh.userData.stageId = spec.id;
    group.add(hitMesh);
    stageHitTargets.push(hitMesh);

    root.add(group);
    stageGroups[spec.id] = group;

    // Explode radially outward + slightly upward
    const len = Math.hypot(spec.pos[0], spec.pos[2]) || 1;
    registerExplode(group, [(spec.pos[0] / len) * 0.68, 0.28, (spec.pos[2] / len) * 0.68]);

    // Data conduit curve from tower base inward and up into the central crystal
    const start = new THREE.Vector3(spec.pos[0] * 0.86, 0.56, spec.pos[2] * 0.86);
    const mid1 = new THREE.Vector3(spec.pos[0] * 0.58, 0.88, spec.pos[2] * 0.58);
    const mid2 = new THREE.Vector3(spec.pos[0] * 0.3, 1.38, spec.pos[2] * 0.3);
    const end = new THREE.Vector3(spec.pos[0] * 0.14, 1.82, spec.pos[2] * 0.14);
    const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);

    const tubeGeo = trackGeo(new THREE.TubeGeometry(curve, 28, 0.022, 8, false));
    const tubeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: spec.color,
        emissive: spec.color,
        emissiveIntensity: 0.18,
        roughness: 0.34,
        metalness: 0.55,
      })
    );
    const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
    enableShadows(tubeMesh, false, false);
    root.add(tubeMesh);

    conduitCurves.push({ id: spec.id, curve, color: new THREE.Color(spec.color) });
  });

  // === 6. Instanced Micro AST Nodes Cloud (56 faceted instances) ===
  const microCount = 56;
  const microGeo = trackGeo(new THREE.OctahedronGeometry(0.048, 0));
  const microMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.45,
      emissive: 0x2a2f52,
      emissiveIntensity: 0.35,
    })
  );
  const microNodes = new THREE.InstancedMesh(microGeo, microMat, microCount);
  microNodes.name = "ast_micro_cloud";
  const microSeeds: { angle: number; radius: number; height: number; speed: number; scale: number; phase: number }[] = [];
  const palette = [
    new THREE.Color(0x14b8a6),
    new THREE.Color(0x3478f6),
    new THREE.Color(0x635bff),
    new THREE.Color(0xa7f3e8),
  ];
  let seed = 4207;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < microCount; i++) {
    const a = (i / microCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const radius = 1.65 + rand() * 1.15;
    const height = 0.85 + rand() * 2.15;
    const speed = (rand() > 0.5 ? 1 : -1) * (0.12 + rand() * 0.16);
    const scale = 0.6 + rand() * 0.95;
    microSeeds.push({ angle: a, radius, height, speed, scale, phase: rand() * Math.PI * 2 });
    microNodes.setColorAt(i, palette[i % palette.length]);
    tmpP.set(Math.cos(a) * radius, height, Math.sin(a) * radius);
    tmpS.setScalar(scale);
    tmpM.compose(tmpP, tmpQ, tmpS);
    microNodes.setMatrixAt(i, tmpM);
  }
  microNodes.instanceMatrix.needsUpdate = true;
  if (microNodes.instanceColor) microNodes.instanceColor.needsUpdate = true;
  microNodes.computeBoundingSphere();
  root.add(microNodes);

  // === 7. Instanced Traveling Signal Packets along Conduits (16 instances) ===
  const packets: ConduitPacket[] = [];
  conduitCurves.forEach((entry) => {
    for (let k = 0; k < 4; k++) {
      packets.push({
        curve: entry.curve,
        offset: k / 4,
        speed: 0.24 + (k % 2) * 0.06,
        color: entry.color,
      });
    }
  });
  const packetGeo = trackGeo(new THREE.SphereGeometry(0.044, 12, 10));
  const packetMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
    })
  );
  const packetMesh = new THREE.InstancedMesh(packetGeo, packetMat, packets.length);
  packets.forEach((p, idx) => packetMesh.setColorAt(idx, p.color));
  if (packetMesh.instanceColor) packetMesh.instanceColor.needsUpdate = true;
  packetMesh.computeBoundingSphere();
  root.add(packetMesh);

  // Soft contact shadow directly under plinth
  const contactGeo = trackGeo(new THREE.PlaneGeometry(7.2, 7.2));
  contactGeo.rotateX(-Math.PI / 2);
  const contactMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  const contactPlane = new THREE.Mesh(contactGeo, contactMat);
  contactPlane.position.y = 0.004;
  root.add(contactPlane);

  // Pre-allocated scratch math objects (zero GC in render loop)
  const scratchPos = new THREE.Vector3();
  const scratchScale = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchEuler = new THREE.Euler();
  const scratchMat = new THREE.Matrix4();
  const scratchTarget = new THREE.Vector3();
  let currentExplode = 0;

  const applyFinish = (presetKey: MaterialFinish) => {
    const p = FINISH_PRESETS[presetKey];
    plinthMat.color.setHex(p.plinthColor);
    plinthMat.roughness = p.plinthRoughness;
    plinthMat.metalness = p.plinthMetalness;
    metalMat.color.setHex(p.metalColor);
    metalMat.roughness = p.metalRoughness;
    metalMat.metalness = p.metalMetalness;
    trimMat.color.setHex(p.trimColor);
    ringAccentMat.color.setHex(p.ringAccent);
    ringAccentMat.emissive.setHex(p.ringAccent);
  };

  const setActiveStage = (stage: StageId) => {
    (Object.keys(stageMaterials) as Exclude<StageId, "overview">[]).forEach((id) => {
      const active = stage === "overview" || stage === id;
      stageMaterials[id].emissiveIntensity = stage === id ? 1.15 : active ? 0.42 : 0.14;
    });
  };

  const update = (elapsed: number, delta: number, explodeTarget: number, activeStage: StageId) => {
    const dt = Math.min(0.05, Math.max(0.001, delta));
    currentExplode = THREE.MathUtils.damp(currentExplode, explodeTarget, 6.5, dt);

    // Exploded view damping
    for (let i = 0; i < explodables.length; i++) {
      const item = explodables[i];
      scratchTarget.copy(item.basePos).addScaledVector(item.explodeOffset, currentExplode);
      item.object.position.lerp(scratchTarget, 1 - Math.exp(-10 * dt));
    }

    // Subtle floating motion for central crystal + continuous rotation
    crystalGroup.position.y += Math.sin(elapsed * 1.4) * 0.038;
    outerCrystal.rotation.y = elapsed * 0.42;
    innerCrystal.rotation.y = -elapsed * 0.9;
    innerCrystal.rotation.x = elapsed * 0.55;
    frameA.rotation.z = elapsed * 0.3;
    frameB.rotation.x = -elapsed * 0.25;

    // Caliper gimbal rings
    outerRing.rotation.y = elapsed * 0.22;
    innerRing.rotation.y = -elapsed * 0.38;
    innerRing.rotation.x = Math.sin(elapsed * 0.4) * 0.22;

    // Subtle stage-specific life animations
    const sandboxCore = stageGroups.sandbox.getObjectByName("sandbox_exec_core");
    if (sandboxCore) {
      sandboxCore.rotation.y = elapsed * 0.85;
      sandboxCore.rotation.x = elapsed * 0.45;
      sandboxCore.position.y = 0.54 + Math.sin(elapsed * 2.1) * 0.04;
    }

    // Active stage breathing glow
    if (activeStage !== "overview") {
      stageMaterials[activeStage].emissiveIntensity = 0.95 + Math.sin(elapsed * 3.2) * 0.25;
    }

    // Update orbital micro AST nodes (no allocations)
    const expRadiusBoost = 1 + currentExplode * 0.32;
    for (let i = 0; i < microCount; i++) {
      const s = microSeeds[i];
      const ang = s.angle + elapsed * s.speed;
      const r = s.radius * expRadiusBoost;
      const y = s.height + Math.sin(elapsed * 0.95 + s.phase) * 0.14 + currentExplode * 0.35;
      scratchPos.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
      scratchEuler.set(elapsed * 0.6 + s.phase, ang, 0);
      scratchQuat.setFromEuler(scratchEuler);
      scratchScale.setScalar(s.scale);
      scratchMat.compose(scratchPos, scratchQuat, scratchScale);
      microNodes.setMatrixAt(i, scratchMat);
    }
    microNodes.instanceMatrix.needsUpdate = true;

    // Update traveling signal packets along conduit curves
    for (let i = 0; i < packets.length; i++) {
      const p = packets[i];
      const t = (p.offset + elapsed * p.speed) % 1;
      p.curve.getPointAt(t, scratchPos);
      scratchPos.y += currentExplode * 0.22;
      const pulse = 0.78 + Math.sin(t * Math.PI) * 0.48;
      scratchQuat.identity();
      scratchScale.setScalar(pulse);
      scratchMat.compose(scratchPos, scratchQuat, scratchScale);
      packetMesh.setMatrixAt(i, scratchMat);
    }
    packetMesh.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  };

  return {
    root,
    outerRing,
    innerRing,
    crystalGroup,
    stageGroups,
    stageHitTargets,
    applyFinish,
    setActiveStage,
    update,
    dispose,
  };
}
