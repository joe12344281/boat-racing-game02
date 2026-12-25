import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const WATER_SOURCE = readFileSync(new URL('../src/game/Water.ts', import.meta.url), 'utf8');

function extractFragmentShader(source) {
  const match = source.match(/const WATER_FRAGMENT_SHADER = \/\* glsl \*\/ `([\s\S]*?)`;/);
  assert.ok(match, 'Expected WATER_FRAGMENT_SHADER template literal in src/game/Water.ts');
  return match[1];
}

test('ocean fragment shader guards foam noise evaluation behind if (vCrest > 0.58)', () => {
  const fragmentShader = extractFragmentShader(WATER_SOURCE);

  const guardMatch = fragmentShader.match(/if\s*\(\s*vCrest\s*>\s*([0-9.]+)\s*\)\s*\{([\s\S]*?)\}/);
  assert.ok(guardMatch, 'Expected foam calculations to be wrapped in an if (vCrest > ...) guard');

  const guardThreshold = Number(guardMatch[1]);
  const guardBody = guardMatch[2];

  // Ensure foam noise trig calls, foam mask, and foam blend are inside the guarded block
  assert.match(guardBody, /\bfloat\s+foamNoise\s*=\s*[\s\S]*?\bsin\s*\([\s\S]*?\bcos\s*\(/);
  assert.match(guardBody, /\bfloat\s+foamMask\s*=\s*smoothstep\(\s*0\.74\s*,\s*0\.98\s*,\s*vCrest\s*\+\s*foamNoise\s*\*\s*0\.16\s*\)/);
  assert.match(guardBody, /\bcolor\s*=\s*mix\(\s*color\s*,[\s\S]*?\bfoamMask\b/);

  // Ensure no unguarded foamNoise or foamMask code exists outside the guard
  const outsideGuard = fragmentShader
    .replace(guardMatch[0], '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(outsideGuard, /\bfoamNoise\b/, 'foamNoise must not be evaluated outside the vCrest guard');
  assert.doesNotMatch(outsideGuard, /\bfoamMask\b/, 'foamMask must not be evaluated outside the vCrest guard');

  // Verify float32 threshold safety: at vCrest == guardThreshold with max foamNoise (1.0),
  // vCrest + 1.0 * 0.16 must not exceed smoothstep lower edge 0.74.
  const maxUnmaskedInput = Math.fround(Math.fround(guardThreshold) + Math.fround(0.16));
  assert.ok(
    maxUnmaskedInput <= Math.fround(0.74),
    `Guard threshold ${guardThreshold} + 0.16 (${maxUnmaskedInput}) exceeds smoothstep edge 0.74`
  );
});
