import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

interface BrokenVariant {
  name: string;
  rule: string;
  target: string;
  replacement: string;
}

const root = path.resolve(import.meta.dirname, "..");
const contractPath = path.join(root, "contracts", "AnimaTerraLedger.sol");
const hardhatCli = path.join(root, "node_modules", "hardhat", "dist", "src", "cli.js");

const variants: BrokenVariant[] = [
  {
    name: "duplicate-contractor-sampler",
    rule: "createProject must reject contractor == sampler",
    target: "            entreprenor == provtagare",
    replacement: "            false",
  },
  {
    name: "relock-goal",
    rule: "lockGoal must reject locking a goal twice",
    target: "        if (goals[id].locked) revert GoalAlreadyLocked();",
    replacement: "        // broken variant: skip lock check",
  },
  {
    name: "control-floor-below-max",
    rule: "lockGoal must require minControlValue > maxValue",
    target: "        if (minControlValue <= maxValue) revert InvalidThreshold();",
    replacement: "        // broken variant: skip threshold check",
  },
  {
    name: "wrong-role-treatment",
    rule: "recordTreatment must allow only entreprenor",
    target: "        if (msg.sender != project.entreprenor) revert NotEntreprenor();",
    replacement: "        // broken variant: skip role check",
  },
  {
    name: "wrong-role-sample",
    rule: "recordSample must allow only provtagare",
    target: "        if (msg.sender != project.provtagare) revert NotProvtagare();",
    replacement: "        // broken variant: skip role check",
  },
  {
    name: "sample-after-last-day",
    rule: "recordSample must reject readings after lastDay",
    target:
      "        if (!goal.locked) revert GoalNotLocked();\n" +
      "        if (block.timestamp > goal.lastDay) revert TrialEnded();\n\n" +
      "        // lockGoal caps total points at MAX_POINTS (50), so this sum fits in uint8.",
    replacement:
      "        if (!goal.locked) revert GoalNotLocked();\n" +
      "        // broken variant: skip lastDay check\n\n" +
      "        // lockGoal caps total points at MAX_POINTS (50), so this sum fits in uint8.",
  },
  {
    name: "close-before-last-day",
    rule: "close must reject closing before lastDay passes",
    target: "        if (block.timestamp <= goal.lastDay) revert TrialNotEnded();",
    replacement: "        // broken variant: skip lastDay check",
  },
  {
    name: "close-without-treatment",
    rule: "close must return Ofullstandig if no treatment was recorded",
    target:
      "        if (treatments[id].lotHash == bytes32(0)) {\n" +
      "            return Verdict.Ofullstandig;\n" +
      "        }",
    replacement: "        // broken variant: skip treatment check",
  },
  {
    name: "skip-missing-sample",
    rule: "close must return Ofullstandig if any point was never sampled",
    target:
      "            if (latestSamples[id][i].evidenceHash == bytes32(0)) {\n" +
      "                return Verdict.Ofullstandig;\n" +
      "            }",
    replacement: "            // broken variant: skip missing-sample check",
  },
  {
    name: "skip-control-floor-verdict",
    rule: "close must return OgiltigKontroll when a control drops below floor",
    target:
      "            if (latestSamples[id][i].value < goal.minControlValue) {\n" +
      "                return Verdict.OgiltigKontroll;\n" +
      "            }",
    replacement: "            // broken variant: skip control floor check",
  },
  {
    name: "skip-treated-threshold",
    rule: "close must return EjUppfyllt when a treated point exceeds maxValue",
    target:
      "            if (latestSamples[id][i].value > goal.maxValue) {\n" +
      "                return Verdict.EjUppfyllt;\n" +
      "            }",
    replacement: "            // broken variant: skip treated threshold check",
  },
  {
    name: "abort-after-last-day",
    rule: "abortProject must reject aborting after lastDay",
    target: "        if (goals[id].locked && block.timestamp > goals[id].lastDay) revert TrialEnded();",
    replacement: "        // broken variant: skip post-lastDay abort check",
  },
];

function runHardhat(args: string[]): { status: number; output: string } {
  const result = spawnSync(process.execPath, [hardhatCli, ...args], {
    cwd: root,
    encoding: "utf8",
  });
  return {
    status: result.status ?? 1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

const original = readFileSync(contractPath, "utf8");
let dirty = false;

function restoreOriginal(): void {
  if (!dirty) return;
  writeFileSync(contractPath, original, "utf8");
  dirty = false;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    restoreOriginal();
    process.exit(1);
  });
}

let caught = 0;
let escaped = 0;
let compileErrors = 0;

try {
  for (const variant of variants) {
    const matches = original.split(variant.target).length - 1;
    if (matches !== 1) {
      throw new Error(
        `Variant "${variant.name}" expected 1 match in AnimaTerraLedger.sol, found ${matches}`,
      );
    }

    const mutated = original.replace(variant.target, variant.replacement);
    writeFileSync(contractPath, mutated, "utf8");
    dirty = true;

    const compile = runHardhat(["compile"]);
    if (compile.status !== 0) {
      compileErrors++;
      console.error(`COMPILE_ERROR  ${variant.name} (${variant.rule})`);
      console.error(compile.output.trim());
      continue;
    }

    const test = runHardhat(["test", "--no-compile"]);
    const failMatch = test.output.match(/(\d+)\s+failing/);
    const failingCount = failMatch ? Number(failMatch[1]) : 0;
    if (test.status !== 0 && failingCount > 0) {
      caught++;
      console.log(`CAUGHT (${failingCount} failing)  ${variant.name}  -- ${variant.rule}`);
    } else {
      escaped++;
      console.error(`ESCAPED            ${variant.name}  -- ${variant.rule}`);
    }
  }
} finally {
  restoreOriginal();
  const cleanCompile = runHardhat(["compile"]);
  if (cleanCompile.status !== 0) {
    console.error("Failed to recompile clean AnimaTerraLedger.sol after restore.");
    process.exit(1);
  }
}

console.log(
  `\nSummary: ${caught}/${variants.length} broken variants caught, ${escaped} escaped, ${compileErrors} compile errors.`,
);

if (escaped > 0 || compileErrors > 0) {
  process.exit(1);
}
