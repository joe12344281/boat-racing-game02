// Shared atmospheric fog distances used by both Environment and OceanWater
export const FOG_NEAR = 180;
export const FOG_FAR = 480;

// Ocean mesh margin beyond FOG_FAR to cover camera offset, lerp lag, and grid snapping
export const OCEAN_MARGIN = 40;

// Wave grid cell spacing preserved from the original 1400 m / 160 segments plane
export const OCEAN_CELL_SIZE = 1400 / 160;
