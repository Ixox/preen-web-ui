export const DEBUG = true;

export const debugLog = (...args: unknown[]) => {
  if (DEBUG) {
    console.log(...args);
  }
};
