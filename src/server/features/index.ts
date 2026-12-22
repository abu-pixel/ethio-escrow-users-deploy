import type { Router } from 'express';

/**
 * SINGLE PLUG-IN BACKEND FEATURE LOADER
 * -----------------------------------------------------------------------------
 * Want to add a new backend API feature in the future?
 * 1. Create a file in src/server/features/myFeature.ts exporting:
 *      export function registerMyFeature(apiRouter: Router) { ... }
 * 2. Import and call it inside registerCustomFeatures(apiRouter) below.
 * Everything else (security headers, rate limiting, app-only lock) applies automatically.
 */

export type FeatureRouteRegistrar = (apiRouter: Router) => void;

const REGISTERED_FEATURES: FeatureRouteRegistrar[] = [
  // Add future backend feature registrars here:
  // registerSavingsFeature,
  // registerMerchantApiFeature,
];

export function registerCustomFeatures(apiRouter: Router): void {
  for (const register of REGISTERED_FEATURES) {
    register(apiRouter);
  }
}
