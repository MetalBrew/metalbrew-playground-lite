// just-bash uses the synchronous gzip subset in its browser entry.
export { gzipSync, gunzipSync } from 'fflate';
export const constants = { Z_BEST_COMPRESSION: 9, Z_BEST_SPEED: 1, Z_DEFAULT_COMPRESSION: 6 };
