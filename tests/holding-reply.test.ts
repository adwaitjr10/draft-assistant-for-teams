import { describe, expect, it } from "vitest";
import { isHoldingReply } from "../host/holding-reply";

describe("holding reply detection", () => {
  it.each([
    "I'll get back to you on this.",
    "Will check and let you know.",
    "Let me check and confirm.",
    "Abhi check karke batata hoon.",
    "Confirm karke bolta hoon patching hui ya nahi.",
    "Thodi der mein bataunga.",
    "Kal ka schedule dekhkar bataunga",
    "मैं देखकर बताता हूँ।",
    "चेक करके बताता हूं",
    "I’ll check the logs.",
    "Ok, will check.",
  ])("flags %s", (draft) => {
    expect(isHoldingReply(draft)).toBe(true);
  });

  it.each([
    "Default 12 ghante baad hota hai; plan mein delayHours ho to wahi.",
    "Kaunse server ki baat kar rahe ho, prod ya uat?",
    "Health check: GET /release-radar-orchestrator/health-check",
    "Haan, kal 11 baje hai.",
    "The scheduler will check the server every 5 minutes.",
    "This query will verify that the patch is installed.",
    "The job will confirm the reboot, then mark it done.",
    "Scans page batata hai ki kaunsa scan fail hua.",
    "Script version check karke batata hai ki update chahiye ya nahi.",
    "कौन सा सर्वर? prod या uat?",
  ])("does not flag %s", (draft) => {
    expect(isHoldingReply(draft)).toBe(false);
  });
});
