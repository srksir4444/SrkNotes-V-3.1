import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const SPIN_RAD_PER_SEC = (Math.PI * 2) / 6;

export function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function addStudioLights(scene) {
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 0.55);
  hemi.position.set(0, 6, 0);
  scene.add(hemi);
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
  keyLight.position.set(4, 6, 5);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
  rimLight.position.set(-5, -3, -4);
  scene.add(rimLight);
}

function applySharedMaterial(root, material) {
  root.traverse((child) => {
    if (child.isMesh) {
      if (child.geometry && !child.geometry.attributes.normal) {
        child.geometry.computeVertexNormals();
      }
      const oldMats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : [];
      for (const m of oldMats) {
        if (m && m !== material) {
          for (const key of Object.keys(m)) {
            const val = m[key];
            if (val && typeof val === 'object' && val.isTexture) val.dispose();
          }
          m.dispose?.();
        }
      }
      child.material = material;
    }
  });
}

function normalizeAndWrap(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const normGroup = new THREE.Group();
  normGroup.add(root);
  if (!box.isEmpty()) {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const scale = 2.0 / maxDim;
    normGroup.scale.setScalar(scale);
    normGroup.position.set(-center.x * scale, -center.y * scale, -center.z * scale);
  }
  const pivot = new THREE.Group();
  pivot.add(normGroup);
  return pivot;
}

function makeAxisLabelSprite(text, colorHex) {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 42px Inter, system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = colorHex;
  g.fillText(text, 32, 34);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.24, 0.24, 1);
  return sprite;
}

function buildAxisArrow(dirVec, length, colorHex, labelText) {
  const grp = new THREE.Group();
  const up = new THREE.Vector3(0, 1, 0);
  const dir = dirVec.clone().normalize();
  const quat = new THREE.Quaternion().setFromUnitVectors(up, dir);

  const shaftMat = new THREE.MeshBasicMaterial({ color: colorHex });
  const shaftGeo = new THREE.CylinderGeometry(0.018, 0.018, Math.max(0.1, length - 0.14), 12);
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  shaft.position.copy(dir.clone().multiplyScalar((length - 0.14) * 0.5));
  shaft.quaternion.copy(quat);
  grp.add(shaft);

  const coneGeo = new THREE.ConeGeometry(0.055, 0.16, 16);
  const cone = new THREE.Mesh(coneGeo, shaftMat);
  cone.position.copy(dir.clone().multiplyScalar(length - 0.08));
  cone.quaternion.copy(quat);
  grp.add(cone);

  const tickPoints = [];
  const perp = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(dir).normalize() : new THREE.Vector3(1, 0, 0);
  for (let i = 1; i <= 5; i++) {
    const p = dir.clone().multiplyScalar((length * 0.86 * i) / 5);
    tickPoints.push(p.clone().addScaledVector(perp, -0.035), p.clone().addScaledVector(perp, 0.035));
  }
  const tickGeo = new THREE.BufferGeometry().setFromPoints(tickPoints);
  const tickMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.85 });
  grp.add(new THREE.LineSegments(tickGeo, tickMat));

  const sprite = makeAxisLabelSprite(labelText, colorHex);
  sprite.position.copy(dir.clone().multiplyScalar(length + 0.14));
  grp.add(sprite);
  return grp;
}

function buildGridPlaneMesh(size, divisions, uVec, vVec, colorHex) {
  const grp = new THREE.Group();
  const pts = [];
  const step = size / divisions;
  for (let i = 0; i <= divisions; i++) {
    const t = i * step;
    pts.push(uVec.clone().multiplyScalar(t), uVec.clone().multiplyScalar(t).addScaledVector(vVec, size));
    pts.push(vVec.clone().multiplyScalar(t), vVec.clone().multiplyScalar(t).addScaledVector(uVec, size));
  }
  const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const lineMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.24 });
  grp.add(new THREE.LineSegments(lineGeo, lineMat));

  const planeGeo = new THREE.BufferGeometry();
  const p0 = new THREE.Vector3(0, 0, 0);
  const p1 = uVec.clone().multiplyScalar(size);
  const p2 = uVec.clone().multiplyScalar(size).addScaledVector(vVec, size);
  const p3 = vVec.clone().multiplyScalar(size);
  planeGeo.setFromPoints([p0, p1, p2, p0, p2, p3]);
  planeGeo.computeVertexNormals();
  const planeMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.06,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  grp.add(new THREE.Mesh(planeGeo, planeMat));
  return grp;
}

function createSceneWithProcedural(kind, colorHex, wireframe = false, aspectRatio = 1) {
  const scene = new THREE.Scene();
  addStudioLights(scene);

  const root = new THREE.Group();
  const col = new THREE.Color(colorHex || '#38bdf8');
  const material = new THREE.MeshStandardMaterial({
    color: col,
    roughness: 0.45,
    metalness: 0.1,
    wireframe: Boolean(wireframe),
    transparent: true,
    opacity: kind === 'cube-simple' ? 0.20 : 0.34,
    side: THREE.DoubleSide,
    depthWrite: kind === 'cylinder' && !wireframe,
  });

  if (kind === 'xy-plane') {
    const ar = Math.max(0.35, Math.min(2.8, aspectRatio || 1));
    const spanX = 0.85 * (ar >= 1 ? Math.min(1.5, Math.sqrt(ar)) : Math.max(0.65, Math.sqrt(ar)));
    const spanZ = 0.85 * (ar <= 1 ? Math.min(1.5, 1 / Math.sqrt(ar)) : Math.max(0.65, 1 / Math.sqrt(ar)));
    const div = 10;
    const gridPts = [];
    for (let i = 0; i <= div; i++) {
      const tx = -spanX + (2 * spanX * i) / div;
      const tz = -spanZ + (2 * spanZ * i) / div;
      gridPts.push(new THREE.Vector3(tx, 0, -spanZ), new THREE.Vector3(tx, 0, spanZ));
      gridPts.push(new THREE.Vector3(-spanX, 0, tz), new THREE.Vector3(spanX, 0, tz));
    }
    const gridMat = new THREE.LineBasicMaterial({ color: colorHex || '#94A3B8', transparent: true, opacity: 0.36 });
    root.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(gridPts), gridMat));

    const floorGeo = new THREE.PlaneGeometry(spanX * 2, spanZ * 2);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMesh = new THREE.Mesh(
      floorGeo,
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: wireframe ? 0.16 : 0.06,
        side: THREE.DoubleSide,
        depthWrite: false,
        wireframe: Boolean(wireframe),
      })
    );
    floorMesh.userData.isPrimaryTint = true;
    root.add(floorMesh);

    const origin = new THREE.Group();
    origin.position.set(-spanX, 0.004, spanZ);
    origin.add(buildAxisArrow(new THREE.Vector3(1, 0, 0), spanX * 2.1, '#FF3B30', 'X'));
    origin.add(buildAxisArrow(new THREE.Vector3(0, 0, -1), spanZ * 2.1, '#34C759', 'Y'));
    root.add(origin);
  } else if (kind === 'cube-xyz') {
    const S = 1.55;
    const o = new THREE.Vector3(-S * 0.5, -S * 0.5, -S * 0.5);
    const axisHolder = new THREE.Group();
    axisHolder.position.copy(o);

    const dirX = new THREE.Vector3(0, 0, 1);
    const dirY = new THREE.Vector3(1, 0, 0);
    const dirZ = new THREE.Vector3(0, 1, 0);

    axisHolder.add(buildAxisArrow(dirX, S * 1.12, '#FF3B30', 'X'));
    axisHolder.add(buildAxisArrow(dirY, S * 1.12, '#34C759', 'Y'));
    axisHolder.add(buildAxisArrow(dirZ, S * 1.12, '#007AFF', 'Z'));

    axisHolder.add(buildGridPlaneMesh(S, 8, dirX, dirY, '#94A3B8'));
    axisHolder.add(buildGridPlaneMesh(S, 8, dirZ, dirX, '#818CF8'));
    axisHolder.add(buildGridPlaneMesh(S, 8, dirY, dirZ, '#34D399'));

    const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(S, S, S));
    const edgeMat = new THREE.LineBasicMaterial({ color: colorHex || '#94A3B8', transparent: true, opacity: 0.34 });
    root.add(new THREE.LineSegments(boxEdges, edgeMat));
    root.add(axisHolder);

    if (wireframe) {
      root.add(new THREE.Mesh(new THREE.BoxGeometry(S, S, S), material));
    }
  } else if (kind === 'cube-simple') {
    const geo = new THREE.BoxGeometry(1.55, 1.55, 1.55);
    const mesh = new THREE.Mesh(geo, material);
    mesh.userData.isPrimaryTint = true;
    root.add(mesh);

    const edges = new THREE.EdgesGeometry(geo);
    const edgeMat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.94 });
    const line = new THREE.LineSegments(edges, edgeMat);
    line.userData.isPrimaryTint = true;
    root.add(line);
  } else {
    const geo = new THREE.CylinderGeometry(0.82, 0.82, 1.65, 36);
    const mesh = new THREE.Mesh(geo, material);
    mesh.userData.isPrimaryTint = true;
    root.add(mesh);

    const edges = new THREE.EdgesGeometry(geo, 24);
    const edgeMat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.88 });
    const line = new THREE.LineSegments(edges, edgeMat);
    line.userData.isPrimaryTint = true;
    root.add(line);
  }

  const pivot = new THREE.Group();
  pivot.add(root);
  scene.add(pivot);

  return { scene, pivot, root, material, mixer: null, hasAnimations: false, duration: 0, isProcedural: true, proceduralKind: kind };
}

function createSceneWithObj(objText, colorHex, wireframe = false) {
  const scene = new THREE.Scene();
  addStudioLights(scene);
  const root = new OBJLoader().parse(objText);
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex || '#ffc034'),
    roughness: 0.42,
    metalness: 0.12,
    wireframe: Boolean(wireframe),
    side: THREE.DoubleSide,
  });
  applySharedMaterial(root, material);
  const pivot = normalizeAndWrap(root);
  scene.add(pivot);
  return { scene, pivot, root, material, mixer: null, hasAnimations: false, duration: 0 };
}

function setMixerToTime(mixer, time, duration) {
  if (!mixer || duration <= 0) return;
  const clamped = time >= duration ? Math.max(0, duration - 0.001) : Math.max(0, time);
  mixer.setTime(clamped);
}

function createSceneWithGlb(glbBuffer, colorHex, wireframe = false, initialTime = 0) {
  return new Promise((resolve, reject) => {
    new GLTFLoader().parse(
      glbBuffer,
      '',
      (gltf) => {
        const scene = new THREE.Scene();
        addStudioLights(scene);
        const root = gltf.scene || (gltf.scenes && gltf.scenes[0]) || new THREE.Group();
        const material = new THREE.MeshStandardMaterial({
          color: new THREE.Color(colorHex || '#ffc034'),
          roughness: 0.42,
          metalness: 0.12,
          wireframe: Boolean(wireframe),
          side: THREE.DoubleSide,
        });
        applySharedMaterial(root, material);

        const animations = Array.isArray(gltf.animations) ? gltf.animations : [];
        const duration = animations.reduce((maxD, clip) => Math.max(maxD, clip.duration || 0), 0);
        const hasAnimations = animations.length > 0 && duration > 0.0001;

        let mixer = null;
        if (hasAnimations) {
          mixer = new THREE.AnimationMixer(root);
          for (const clip of animations) {
            const action = mixer.clipAction(clip);
            action.setLoop(THREE.LoopRepeat, Infinity);
            action.play();
          }
          mixer.setTime(0);
        }
        const pivot = normalizeAndWrap(root);
        scene.add(pivot);
        if (hasAnimations && initialTime > 0) setMixerToTime(mixer, initialTime, duration);
        resolve({ scene, pivot, root, material, mixer, hasAnimations, duration });
      },
      (err) => reject(err || new Error('Failed to parse GLB'))
    );
  });
}

function updateBuiltColor(built, hex) {
  if (!built) return;
  built.material.color.set(hex);
  if (built.isProcedural && built.root) {
    built.root.traverse((child) => {
      if (child.userData?.isPrimaryTint && child.material?.color) {
        child.material.color.set(hex);
      }
    });
  }
}

function disposeSceneResources(root, material, mixer = null) {
  if (mixer) {
    try { mixer.stopAllAction(); if (root) mixer.uncacheRoot(root); } catch {}
  }
  if (root) {
    root.traverse((child) => {
      if (child.geometry) child.geometry.dispose();
      const mats = Array.isArray(child.material) ? child.material : child.material ? [child.material] : [];
      for (const m of mats) {
        if (m && m !== material) {
          m.map?.dispose?.();
          m.dispose?.();
        }
      }
    });
  }
  if (material) material.dispose();
}

function positionCamera(camera, orbit) {
  const theta = orbit?.theta ?? 0.65;
  const phi = Math.max(0.04, Math.min(Math.PI - 0.04, orbit?.phi ?? 1.15));
  const dist = Math.max(1.6, Math.min(12, orbit?.distance ?? 4.2));
  const px = orbit?.panX ?? 0;
  const py = orbit?.panY ?? 0;
  camera.position.set(
    px + dist * Math.sin(phi) * Math.sin(theta),
    py + dist * Math.cos(phi),
    dist * Math.sin(phi) * Math.cos(theta)
  );
  camera.lookAt(px, py, 0);
}

let _snapshotRenderer = null;
function getSnapshotRenderer(width, height) {
  if (!_snapshotRenderer) {
    _snapshotRenderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    _snapshotRenderer.setPixelRatio(1);
    _snapshotRenderer.setClearColor(0x000000, 0);
  }
  _snapshotRenderer.setSize(width, height, false);
  return _snapshotRenderer;
}

export function renderProceduralToSnapshot(
  kind,
  colorHex = '#38bdf8',
  orbitState = { theta: -0.56, phi: 1.08, distance: 4.3, wireframe: false, panX: 0, panY: 0 },
  width = 512,
  height = 512
) {
  const renderer = getSnapshotRenderer(width, height);
  const aspect = Math.max(0.3, Math.min(3.5, width / Math.max(1, height)));
  const camera = new THREE.PerspectiveCamera(30, aspect, 0.1, 100);
  positionCamera(camera, orbitState);
  const { scene, root, material } = createSceneWithProcedural(kind, colorHex, orbitState?.wireframe, aspect);
  renderer.clear();
  renderer.render(scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');
  disposeSceneResources(root, material);
  return dataUrl;
}

export function renderObjToSnapshot(
  objText,
  colorHex = '#ffc034',
  orbitState = { theta: 0.65, phi: 1.15, distance: 4.2, wireframe: false },
  width = 512,
  height = 512
) {
  const renderer = getSnapshotRenderer(width, height);
  const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 100);
  positionCamera(camera, orbitState);
  const { scene, root, material } = createSceneWithObj(objText, colorHex, orbitState?.wireframe);
  renderer.clear();
  renderer.render(scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');
  disposeSceneResources(root, material);
  return dataUrl;
}

export async function renderModelToSnapshot(
  modelSource,
  colorHex = '#ffc034',
  orbitState = { theta: 0.65, phi: 1.15, distance: 4.2, wireframe: false },
  animTime = 0,
  width = 512,
  height = 512
) {
  if (modelSource?.format === 'procedural') {
    const dataUrl = renderProceduralToSnapshot(modelSource.proceduralKind, colorHex, orbitState, width, height);
    return { dataUrl, hasAnimations: false, duration: 0 };
  }
  const isGlb = modelSource?.format === 'glb' || Boolean(modelSource?.glbBase64 || modelSource?.glbBuffer);
  let built;
  if (isGlb) {
    const buffer = modelSource.glbBuffer || base64ToArrayBuffer(modelSource.glbBase64 || '');
    built = await createSceneWithGlb(buffer, colorHex, orbitState?.wireframe, animTime);
  } else {
    built = createSceneWithObj(modelSource?.objText || '', colorHex, orbitState?.wireframe);
  }
  const renderer = getSnapshotRenderer(width, height);
  const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 100);
  positionCamera(camera, orbitState);
  renderer.clear();
  renderer.render(built.scene, camera);
  const dataUrl = renderer.domElement.toDataURL('image/png');
  disposeSceneResources(built.root, built.material, built.mixer);
  return { dataUrl, hasAnimations: built.hasAnimations, duration: built.duration };
}

const _bgPlayers = new Map();

function getModelSourceKey(item) {
  if (item.format === 'procedural') {
    const ar = item.proceduralKind === 'xy-plane' ? `:${Math.round(((item.w || 1) / Math.max(1, item.h || 1)) * 20)}` : '';
    return `proc:${item.proceduralKind}${ar}`;
  }
  const raw = item.format === 'glb' ? item.glbBase64 || '' : item.objText || '';
  return `${item.format || 'obj'}:${raw.length}:${raw.slice(0, 24)}`;
}

export function disposeBackgroundModel(id) {
  const entry = _bgPlayers.get(id);
  if (!entry) return;
  entry.disposed = true;
  if (entry.built) {
    disposeSceneResources(entry.built.root, entry.built.material, entry.built.mixer);
    entry.built = null;
  }
  _bgPlayers.delete(id);
}

export function pruneBackgroundModels(keepIdsSet) {
  for (const id of Array.from(_bgPlayers.keys())) {
    if (!keepIdsSet || !keepIdsSet.has(id)) disposeBackgroundModel(id);
  }
}

export function syncBackgroundModelState(id, orbitState, animState) {
  const entry = _bgPlayers.get(id);
  if (!entry) return;
  if (orbitState) {
    entry.orbit = {
      theta: orbitState.theta ?? entry.orbit.theta,
      phi: orbitState.phi ?? entry.orbit.phi,
      distance: orbitState.distance ?? entry.orbit.distance,
      panX: orbitState.panX ?? entry.orbit.panX ?? 0,
      panY: orbitState.panY ?? entry.orbit.panY ?? 0,
      wireframe: Boolean(orbitState.wireframe),
    };
  }
  if (animState && typeof animState.time === 'number') {
    entry.animTime = animState.time;
    if (entry.built?.mixer && entry.built.duration > 0) setMixerToTime(entry.built.mixer, entry.animTime, entry.built.duration);
  }
  entry.lastAdvanceNow = 0;
}

export function getBackgroundModelLiveState(item) {
  if (!item) return null;
  const entry = _bgPlayers.get(item.id);
  if (!entry) {
    return {
      orbitState: item.orbitState ? { ...item.orbitState } : undefined,
      animState: item.animState ? { ...item.animState } : undefined,
    };
  }
  return {
    orbitState: { ...(item.orbitState || {}), ...entry.orbit },
    animState: item.animState ? { ...item.animState, time: entry.animTime } : undefined,
  };
}

export function captureBackgroundModelState(item, colorHex) {
  if (!item) return null;
  const entry = _bgPlayers.get(item.id);
  if (!entry || entry.status !== 'ready' || !entry.built) return null;
  const built = entry.built;
  const hex = colorHex || '#ffc034';
  if (entry.lastColorHex !== hex) { updateBuiltColor(built, hex); entry.lastColorHex = hex; }
  const wf = Boolean(item.orbitState?.wireframe ?? entry.orbit.wireframe);
  if (entry.lastWireframe !== wf) { built.material.wireframe = wf; entry.lastWireframe = wf; }
  if (built.mixer && built.duration > 0) setMixerToTime(built.mixer, entry.animTime, built.duration);

  const aspect = Math.max(0.3, Math.min(3.5, (item.w || 1) / Math.max(1, item.h || 1)));
  const rw = aspect >= 1 ? 512 : Math.max(160, Math.round(512 * aspect));
  const rh = aspect >= 1 ? Math.max(160, Math.round(512 / aspect)) : 512;
  const renderer = getSnapshotRenderer(rw, rh);
  entry.camera.aspect = rw / rh;
  entry.camera.updateProjectionMatrix();
  positionCamera(entry.camera, entry.orbit);
  renderer.clear();
  renderer.render(built.scene, entry.camera);
  const src = renderer.domElement.toDataURL('image/png');
  return {
    src,
    orbitState: { ...(item.orbitState || {}), ...entry.orbit, wireframe: wf },
    animState: item.animState ? { ...item.animState, time: entry.animTime } : undefined,
  };
}

export function renderBackgroundModelFrame(item, colorHex, now, pixelSize = 384, onReady = null) {
  if (!item || item.type !== 'model3d') return null;
  const isSpinning = Boolean(item.orbitState?.spinning);
  const isAnimPlaying = Boolean(item.animState?.hasAnimations && item.animState?.playing);
  if (!isSpinning && !isAnimPlaying) return null;

  const srcKey = getModelSourceKey(item);
  let entry = _bgPlayers.get(item.id);
  if (entry && entry.sourceKey !== srcKey) { disposeBackgroundModel(item.id); entry = null; }

  if (!entry) {
    entry = {
      id: item.id,
      sourceKey: srcKey,
      status: 'loading',
      disposed: false,
      built: null,
      camera: new THREE.PerspectiveCamera(30, 1, 0.1, 100),
      orbit: {
        theta: item.orbitState?.theta ?? 0.65,
        phi: item.orbitState?.phi ?? 1.15,
        distance: item.orbitState?.distance ?? 4.2,
        panX: item.orbitState?.panX ?? 0,
        panY: item.orbitState?.panY ?? 0,
        wireframe: Boolean(item.orbitState?.wireframe),
      },
      animTime: item.animState?.time || 0,
      lastColorHex: colorHex || '#ffc034',
      lastWireframe: Boolean(item.orbitState?.wireframe),
      lastAdvanceNow: now,
    };
    _bgPlayers.set(item.id, entry);

    if (item.format === 'procedural') {
      try {
        const aspect = Math.max(0.35, Math.min(2.8, (item.w || 1) / Math.max(1, item.h || 1)));
        entry.built = createSceneWithProcedural(item.proceduralKind, entry.lastColorHex, entry.lastWireframe, aspect);
        entry.status = 'ready';
      } catch {
        entry.status = 'error';
        return null;
      }
    } else if (item.format === 'glb' && item.glbBase64) {
      try {
        const buffer = base64ToArrayBuffer(item.glbBase64);
        createSceneWithGlb(buffer, entry.lastColorHex, entry.lastWireframe, entry.animTime)
          .then((built) => {
            if (entry.disposed) { disposeSceneResources(built.root, built.material, built.mixer); return; }
            entry.built = built; entry.status = 'ready'; entry.lastAdvanceNow = performance.now(); onReady?.();
          })
          .catch(() => { if (!entry.disposed) entry.status = 'error'; });
      } catch { entry.status = 'error'; }
      return null;
    } else {
      try {
        entry.built = createSceneWithObj(item.objText || '', entry.lastColorHex, entry.lastWireframe);
        entry.status = 'ready';
      } catch { entry.status = 'error'; return null; }
    }
  }

  if (entry.status !== 'ready' || !entry.built) return null;
  const built = entry.built;

  let dt = 0;
  if (entry.lastAdvanceNow > 0) {
    const gap = now - entry.lastAdvanceNow;
    if (gap > 0 && gap <= 250) dt = Math.min(0.06, gap / 1000);
  }
  entry.lastAdvanceNow = now;

  entry.orbit.phi = item.orbitState?.phi ?? entry.orbit.phi;
  entry.orbit.distance = item.orbitState?.distance ?? entry.orbit.distance;
  entry.orbit.panX = item.orbitState?.panX ?? entry.orbit.panX ?? 0;
  entry.orbit.panY = item.orbitState?.panY ?? entry.orbit.panY ?? 0;
  entry.orbit.wireframe = Boolean(item.orbitState?.wireframe);

  if (isSpinning && dt > 0) entry.orbit.theta += SPIN_RAD_PER_SEC * dt;
  if (isAnimPlaying && built.mixer && built.duration > 0 && dt > 0) {
    entry.animTime = (entry.animTime + dt) % built.duration;
    setMixerToTime(built.mixer, entry.animTime, built.duration);
  }

  const hex = colorHex || '#ffc034';
  if (entry.lastColorHex !== hex) { updateBuiltColor(built, hex); entry.lastColorHex = hex; }
  if (entry.lastWireframe !== entry.orbit.wireframe) { built.material.wireframe = entry.orbit.wireframe; entry.lastWireframe = entry.orbit.wireframe; }

  const clampedRes = Math.max(128, Math.min(512, Math.round(pixelSize)));
  const aspect = Math.max(0.25, Math.min(4, (item.w || 1) / (item.h || 1)));
  const rw = aspect >= 1 ? clampedRes : Math.max(96, Math.round(clampedRes * aspect));
  const rh = aspect >= 1 ? Math.max(96, Math.round(clampedRes / aspect)) : clampedRes;

  const renderer = getSnapshotRenderer(rw, rh);
  if (Math.abs(entry.camera.aspect - rw / rh) > 0.001) {
    entry.camera.aspect = rw / rh;
    entry.camera.updateProjectionMatrix();
  }
  positionCamera(entry.camera, entry.orbit);
  renderer.clear();
  renderer.render(built.scene, entry.camera);
  return renderer.domElement;
}

export default function Model3DViewer({
  item,
  screenRect,
  colorHex,
  isDark,
  autoSpin = false,
  initialAutoPlayAnim = false,
  commitRef = null,
  onToggleSpin,
  onCommit,
}) {
  const mountRef = useRef(null);
  const orbitRef = useRef({
    theta: item.orbitState?.theta ?? 0.65,
    phi: item.orbitState?.phi ?? 1.15,
    distance: item.orbitState?.distance ?? 4.2,
    panX: item.orbitState?.panX ?? 0,
    panY: item.orbitState?.panY ?? 0,
    wireframe: Boolean(item.orbitState?.wireframe),
  });
  const [wireframe, setWireframe] = useState(Boolean(item.orbitState?.wireframe));
  const [isLoading, setIsLoading] = useState(item.format === 'glb');

  const [hasAnim, setHasAnim] = useState(Boolean(item.animState?.hasAnimations));
  const [animDuration, setAnimDuration] = useState(item.animState?.duration || 0);
  const [animPlaying, setAnimPlaying] = useState(Boolean(initialAutoPlayAnim));
  const [animUiTime, setAnimUiTime] = useState(item.animState?.time || 0);

  const animPlayingRef = useRef(Boolean(initialAutoPlayAnim));
  const animTimeRef = useRef(item.animState?.time || 0);
  const animDurationRef = useRef(item.animState?.duration || 0);
  const hasAnimRef = useRef(Boolean(item.animState?.hasAnimations));
  const scrubbingRef = useRef(false);

  const autoSpinRef = useRef(autoSpin);
  const colorHexRef = useRef(colorHex);
  const pointersRef = useRef(new Map());
  const pinchDistRef = useRef(null);
  const panModeRef = useRef(false);
  const lastPtrRef = useRef({ x: 0, y: 0 });
  const engineRef = useRef(null);
  const finishCommitRef = useRef(null);

  useEffect(() => { autoSpinRef.current = autoSpin; }, [autoSpin]);
  useEffect(() => { animPlayingRef.current = animPlaying; }, [animPlaying]);
  useEffect(() => { colorHexRef.current = colorHex; }, [colorHex]);

  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;
    const w = Math.max(80, Math.round(screenRect.w));
    const h = Math.max(80, Math.round(screenRect.h));

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    } catch { return; }

    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const camera = new THREE.PerspectiveCamera(30, w / h, 0.1, 100);
    let cancelled = false, rafId = null, builtScene = null;

    const startEngine = (built) => {
      if (cancelled) { disposeSceneResources(built.root, built.material, built.mixer); return; }
      builtScene = built;
      setIsLoading(false);

      hasAnimRef.current = built.hasAnimations;
      animDurationRef.current = built.duration;
      setHasAnim(built.hasAnimations);
      setAnimDuration(built.duration);

      if (built.hasAnimations) {
        const clampedStart = built.duration > 0 ? Math.max(0, Math.min(built.duration, animTimeRef.current)) : 0;
        animTimeRef.current = clampedStart;
        setAnimUiTime(clampedStart);
        setMixerToTime(built.mixer, clampedStart, built.duration);
      } else {
        animPlayingRef.current = false;
        setAnimPlaying(false);
      }

      const renderNow = () => {
        positionCamera(camera, orbitRef.current);
        renderer.render(built.scene, camera);
      };
      renderNow();

      engineRef.current = {
        renderer, camera, scene: built.scene, root: built.root, material: built.material,
        mixer: built.mixer, hasAnimations: built.hasAnimations, duration: built.duration,
        isProcedural: built.isProcedural, renderNow,
      };

      let lastTime = performance.now(), lastUiSync = lastTime;
      const loop = (now) => {
        rafId = requestAnimationFrame(loop);
        const dt = Math.min(0.05, (now - lastTime) / 1000);
        lastTime = now;
        let dirty = false;
        if (autoSpinRef.current && pointersRef.current.size === 0) {
          orbitRef.current.theta += SPIN_RAD_PER_SEC * dt;
          dirty = true;
        }
        if (animPlayingRef.current && built.mixer && built.duration > 0 && !scrubbingRef.current) {
          animTimeRef.current = (animTimeRef.current + dt) % built.duration;
          setMixerToTime(built.mixer, animTimeRef.current, built.duration);
          dirty = true;
          if (now - lastUiSync >= 40) { lastUiSync = now; setAnimUiTime(animTimeRef.current); }
        }
        if (dirty) renderNow();
      };
      rafId = requestAnimationFrame(loop);
    };

    if (item.format === 'procedural') {
      setIsLoading(false);
      try {
        startEngine(createSceneWithProcedural(item.proceduralKind, colorHexRef.current, orbitRef.current.wireframe, w / Math.max(1, h)));
      } catch {}
    } else if (item.format === 'glb' && item.glbBase64) {
      setIsLoading(true);
      try {
        const buffer = base64ToArrayBuffer(item.glbBase64);
        createSceneWithGlb(buffer, colorHexRef.current, orbitRef.current.wireframe, animTimeRef.current)
          .then(startEngine)
          .catch(() => { if (!cancelled) setIsLoading(false); });
      } catch { setIsLoading(false); }
    } else {
      setIsLoading(false);
      try {
        startEngine(createSceneWithObj(item.objText || '', colorHexRef.current, orbitRef.current.wireframe));
      } catch {}
    }

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      engineRef.current = null;
      if (builtScene) disposeSceneResources(builtScene.root, builtScene.material, builtScene.mixer);
      renderer.dispose();
      try { renderer.forceContextLoss(); } catch {}
      host.innerHTML = '';
    };
  }, [item.id, item.format, item.proceduralKind, item.objText, item.glbBase64, screenRect.w, screenRect.h]);

  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    updateBuiltColor(eng, colorHex || '#ffc034');
    eng.renderNow();
  }, [colorHex]);

  useEffect(() => {
    orbitRef.current.wireframe = wireframe;
    const eng = engineRef.current;
    if (!eng) return;
    eng.material.wireframe = wireframe;
    eng.renderNow();
  }, [wireframe]);

  const handleScrubChange = (nextTime) => {
    const dur = animDurationRef.current;
    const clamped = Math.max(0, Math.min(dur, nextTime));
    animTimeRef.current = clamped;
    setAnimUiTime(clamped);
    const eng = engineRef.current;
    if (eng?.mixer && dur > 0) {
      setMixerToTime(eng.mixer, clamped, dur);
      eng.renderNow();
    }
  };

  const finishAndCommit = () => {
    const eng = engineRef.current;
    let snap = item.src;
    if (eng) {
      eng.renderNow();
      snap = eng.renderer.domElement.toDataURL('image/png');
    }
    const nextOrbitState = { ...orbitRef.current, spinning: Boolean(autoSpinRef.current) };
    const nextAnimState = hasAnimRef.current
      ? { hasAnimations: true, duration: animDurationRef.current, time: animTimeRef.current, playing: Boolean(animPlayingRef.current) }
      : item.animState;

    if (nextOrbitState.spinning || nextAnimState?.playing) syncBackgroundModelState(item.id, nextOrbitState, nextAnimState);
    else disposeBackgroundModel(item.id);

    onCommit(item.id, snap, nextOrbitState, nextAnimState);
  };
  finishCommitRef.current = finishAndCommit;

  useEffect(() => {
    if (commitRef) commitRef.current = () => finishCommitRef.current?.();
    return () => { if (commitRef) commitRef.current = null; };
  }, [commitRef]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finishCommitRef.current?.(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const onPointerDown = (e) => {
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    panModeRef.current = e.button === 2 || e.shiftKey;
    if (pointersRef.current.size === 1) {
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
      pinchDistRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
    }
  };

  const onPointerMove = (e) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    e.stopPropagation();
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      if (pinchDistRef.current) {
        const ratio = pinchDistRef.current / dist;
        orbitRef.current.distance = Math.max(1.6, Math.min(12, orbitRef.current.distance * ratio));
        engineRef.current?.renderNow();
      }
      pinchDistRef.current = dist;
      return;
    }

    if (pointersRef.current.size === 1) {
      const dx = (e.clientX - lastPtrRef.current.x) * (item.flipX ? -1 : 1);
      const dy = (e.clientY - lastPtrRef.current.y) * (item.flipY ? -1 : 1);
      lastPtrRef.current = { x: e.clientX, y: e.clientY };
      if (panModeRef.current || (e.buttons & 2) !== 0 || e.shiftKey) {
        const scale = orbitRef.current.distance * 0.0022;
        orbitRef.current.panX = Math.max(-2.5, Math.min(2.5, (orbitRef.current.panX || 0) - dx * scale));
        orbitRef.current.panY = Math.max(-2.5, Math.min(2.5, (orbitRef.current.panY || 0) + dy * scale));
      } else {
        orbitRef.current.theta -= dx * 0.012;
        orbitRef.current.phi = Math.max(0.04, Math.min(Math.PI - 0.04, orbitRef.current.phi - dy * 0.012));
      }
      engineRef.current?.renderNow();
    }
  };

  const onPointerUp = (e) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    e.stopPropagation();
    pointersRef.current.delete(e.pointerId);
    pinchDistRef.current = null;
    panModeRef.current = false;
    if (pointersRef.current.size === 1) {
      const [remaining] = Array.from(pointersRef.current.values());
      lastPtrRef.current = { x: remaining.x, y: remaining.y };
    }
  };

  const onWheel = (e) => {
    e.stopPropagation();
    orbitRef.current.distance = Math.max(1.6, Math.min(12, orbitRef.current.distance * (e.deltaY > 0 ? 1.08 : 0.92)));
    engineRef.current?.renderNow();
  };

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const boxW = Math.max(80, screenRect.w);
  const boxH = Math.max(80, screenRect.h);
  const ctrlLeft = Math.max(10, Math.min(vw - 124, screenRect.x + boxW + 12));
  const ctrlTop = Math.max(56, Math.min(vh - (hasAnim ? 210 : 170), screenRect.y));

  const scrubW = Math.max(170, Math.min(boxW, vw - 24));
  const scrubLeft = Math.max(12, Math.min(vw - scrubW - 12, screenRect.x + (boxW - scrubW) * 0.5));
  const scrubTop = Math.max(56, Math.min(vh - 46, screenRect.y + boxH + 10));

  const btnCls = `px-2 py-1.5 rounded-lg text-[11px] font-semibold border backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
    isDark ? 'bg-[#1c1c1e]/92 border-white/15 text-white hover:bg-white/15' : 'bg-white/95 border-slate-900/15 text-slate-800 hover:bg-slate-100'
  }`;

  return (
    <>
      <div className="fixed inset-0 z-20" onPointerDown={(e) => { e.stopPropagation(); finishAndCommit(); }} />

      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={onWheel}
        title="Drag to Orbit • Right-Drag or Shift+Drag to Pan • Scroll to Zoom"
        style={{
          left: `${screenRect.x}px`,
          top: `${screenRect.y}px`,
          width: `${boxW}px`,
          height: `${boxH}px`,
          transform: item.rotation ? `rotate(${item.rotation}rad)` : undefined,
        }}
        className="fixed z-[25] rounded-lg border-2 border-sky-400/80 cursor-grab active:cursor-grabbing touch-none"
      >
        <div
          ref={mountRef}
          className="w-full h-full pointer-events-none"
          style={{
            transform: item.flipX || item.flipY ? `scale(${item.flipX ? -1 : 1}, ${item.flipY ? -1 : 1})` : undefined,
          }}
        />
        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${isDark ? 'bg-neutral-900/85 text-white/90' : 'bg-white/90 text-slate-800'}`}>
              Loading 3D...
            </span>
          </div>
        )}
      </div>

      <div onPointerDown={(e) => e.stopPropagation()} style={{ left: `${ctrlLeft}px`, top: `${ctrlTop}px` }} className="fixed z-[25] flex flex-col gap-1.5">
        {hasAnim && (
          <button type="button" onClick={() => setAnimPlaying((p) => !p)} className={`${btnCls} ${animPlaying ? 'border-emerald-400 text-emerald-400' : ''}`}>
            <span>{animPlaying ? '⏸ Pause Anim' : '▶ Play Anim'}</span>
          </button>
        )}
        <button type="button" onClick={() => onToggleSpin?.()} className={`${btnCls} ${autoSpin ? 'border-amber-400 text-amber-400' : ''}`}>
          <span>{autoSpin ? '⏹ Stop Spin' : '▶ Spin 360°'}</span>
        </button>
        <button type="button" onClick={() => setWireframe((w) => !w)} className={`${btnCls} ${wireframe ? 'border-sky-400 text-sky-400' : ''}`}>
          <span>{wireframe ? 'Solid' : 'Wireframe'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            const defOrbit =
              item.proceduralKind === 'xy-plane'
                ? { theta: 0, phi: 0.06, distance: 4.3 }
                : item.proceduralKind === 'cube-simple'
                ? { theta: -0.56, phi: 1.08, distance: 4.3 }
                : item.proceduralKind === 'cube-xyz'
                ? { theta: 0.68, phi: 1.02, distance: 4.5 }
                : { theta: 0.65, phi: 1.15, distance: 4.2 };
            orbitRef.current = { ...defOrbit, panX: 0, panY: 0, wireframe: orbitRef.current.wireframe };
            engineRef.current?.renderNow();
          }}
          className={btnCls}
          title="Reset 3D Orbit & Pan"
        >
          <span>↺ Reset 3D</span>
        </button>
        <button type="button" onClick={finishAndCommit} className="px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-sky-500 hover:bg-sky-400 text-white cursor-pointer">
          ✓ Done
        </button>
      </div>

      {hasAnim && animDuration > 0 && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{ left: `${scrubLeft}px`, top: `${scrubTop}px`, width: `${scrubW}px` }}
          className={`fixed z-[25] flex items-center gap-2 px-2.5 py-1.5 rounded-lg border backdrop-blur-md ${isDark ? 'bg-[#1c1c1e]/92 border-white/15 text-white' : 'bg-white/95 border-slate-900/15 text-slate-800'}`}
        >
          <input
            type="range" min={0} max={animDuration} step={0.01} value={Math.min(animDuration, Math.max(0, animUiTime))}
            onPointerDown={() => { scrubbingRef.current = true; setAnimPlaying(false); }}
            onPointerUp={() => { scrubbingRef.current = false; }}
            onPointerCancel={() => { scrubbingRef.current = false; }}
            onChange={(e) => handleScrubChange(parseFloat(e.target.value))}
            className="flex-1 h-1.5 accent-emerald-400 cursor-pointer"
          />
          <span className="text-[10px] font-semibold tabular-nums opacity-80 whitespace-nowrap">
            {animUiTime.toFixed(1)}s / {animDuration.toFixed(1)}s
          </span>
        </div>
      )}
    </>
  );
}
