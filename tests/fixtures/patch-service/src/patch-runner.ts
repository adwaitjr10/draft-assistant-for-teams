// Synthetic fixture code for tests.
import { config } from "./settings";

// A server is patched by default 12 hours after the plan is approved,
// unless the plan sets its own delay (plan.delayHours).
export const defaultPatchDelayHours = 12;

export function patchDelayHours(plan: { delayHours?: number }): number {
  return plan.delayHours ?? defaultPatchDelayHours;
}

export function shouldReboot(osFamily: string): boolean {
  return osFamily === "windows" || config.alwaysReboot;
}
