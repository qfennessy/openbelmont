// The simple cars: a few hundred triangles each, for far off and for a device too slow for the good ones (cars.mjs).
// Each stands for the car that its seed draws there: the same kind of body and the same paint, so that nothing changes
// color when the good car takes its place. Illustration only. Belmont and Charlottesville have the same file.
//
// Interface: createPlainCars(THREE) -> {parked(shape, capacity), moving(shape, paint)}; shape: one of SHAPES
import {bodyGeometry, PAINT_MARK} from "../../../viewer/vehicles.js";
import {plainTruck} from "./truck.mjs";

export const SHAPES = ["sedan", "wagon", "suv", "pickup", "van", "truck"];

/** A body in two parts: its paint, in white to be tinted, and all the rest in its own colors. */
export function plainParts(THREE, shape) {
  if (shape === "truck") return plainTruck(THREE);
  const whole = bodyGeometry(shape).toNonIndexed(), from = whole.getAttribute("color"), mark = new THREE.Color(PAINT_MARK), lists = {paint: [], rest: []};
  for (let i = 0; i < from.count; i += 3) lists[from.getX(i) === mark.r && from.getY(i) === mark.g && from.getZ(i) === mark.b ? "paint" : "rest"].push(i, i + 1, i + 2);
  return Object.fromEntries(Object.entries(lists).map(([part, list]) => {
    const g = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "color"]) {
      const a = whole.getAttribute(name), out = new Float32Array(list.length * 3);
      list.forEach((i, k) => part === "paint" && name === "color" ? out.fill(1, k * 3, k * 3 + 3) : out.set([a.getX(i), a.getY(i), a.getZ(i)], k * 3));
      g.setAttribute(name, new THREE.BufferAttribute(out, 3));
    }
    return [part, g];
  }));
}

export function createPlainCars(THREE) {
  const made = new Map(), paints = new Map();
  const parts = shape => made.get(shape) || made.set(shape, plainParts(THREE, shape)).get(shape);
  // The panels are seen from both sides, as viewer/vehicles.js draws them.
  const material = new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide});
  const painted = color => paints.get(color) || paints.set(color, new THREE.MeshLambertMaterial({color, vertexColors: true, side: THREE.DoubleSide})).get(color);

  /** Parked cars of one shape: {shape, meshes, set(i, matrix, paint), count(n)}. */
  function parked(shape, capacity) {
    const color = new THREE.Color(), meshes = Object.entries(parts(shape)).map(([part, g]) => {
      const mesh = new THREE.InstancedMesh(g, material, capacity);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      mesh.userData.paint = part === "paint";
      return mesh;
    });
    return {
      shape,
      meshes,
      set(i, matrix, paint) {
        for (const mesh of meshes) {
          mesh.setMatrixAt(i, matrix);
          if (mesh.userData.paint) mesh.setColorAt(i, color.set(paint));
        }
      },
      count(n) {
        for (const mesh of meshes) {
          mesh.count = n;
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      },
    };
  }

  /** One moving car. Its geometry is shared (userData.keep). */
  function moving(shape, paint) {
    const body = new THREE.Group();
    for (const [part, g] of Object.entries(parts(shape))) {
      const mesh = new THREE.Mesh(g, part === "paint" ? painted(paint) : material);
      mesh.receiveShadow = mesh.userData.keep = true;
      body.add(mesh);
    }
    body.name = "simple " + shape;
    return body;
  }
  return {parked, moving};
}
