import * as THREE from 'three';

/**
 * Writes the -Z-forward unit direction vector for a Y-axis heading (in radians)
 * into `target` and returns `target`.
 */
export function setForwardFromHeading(
  heading: number,
  target = new THREE.Vector3()
): THREE.Vector3 {
  return target.set(-Math.sin(heading), 0, -Math.cos(heading));
}

/**
 * Writes the +X-right unit direction vector for a -Z-forward Y-axis heading
 * (in radians) into `target` and returns `target`.
 */
export function setRightFromHeading(
  heading: number,
  target = new THREE.Vector3()
): THREE.Vector3 {
  return target.set(Math.cos(heading), 0, -Math.sin(heading));
}

/**
 * Writes both the -Z-forward and +X-right XZ basis vectors for `heading`
 * into caller-provided `THREE.Vector3` targets without allocating.
 */
export function setHeadingBasis(
  heading: number,
  forwardTarget: THREE.Vector3,
  rightTarget: THREE.Vector3
): void {
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  forwardTarget.set(-sin, 0, -cos);
  rightTarget.set(cos, 0, -sin);
}

/**
 * Returns the Y-axis heading (in radians) that orients a -Z-forward object
 * along the XZ direction `(dx, dz)`.
 */
export function headingFromDirectionXZ(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

/**
 * Writes the normalized XZ right-hand perpendicular `(-dir.z, 0, dir.x)` into
 * `target` and returns `target`. Safe when `dir === target`, and returns
 * `(0, 0, 0)` for zero-length XZ input.
 */
export function setRightPerpendicularXZ(
  dir: THREE.Vector3,
  target = new THREE.Vector3()
): THREE.Vector3 {
  const dx = dir.x;
  const dz = dir.z;
  return target.set(-dz, 0, dx).normalize();
}
