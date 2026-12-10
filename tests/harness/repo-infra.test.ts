import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import YAML from "yaml";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initTempRepoWithStubNpm(): { repoDir: string; binDir: string; npmLog: string } {
  const base = makeTempDir("repo-infra-hook-");
  const repoDir = path.join(base, "repo");
  const binDir = path.join(base, "bin");
  const npmLog = path.join(base, "npm.log");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });

  execFileSync("git", ["init", "-b", "main"], { cwd: repoDir, stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "test@example.com"], {
    cwd: repoDir,
    stdio: "pipe",
  });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoDir, stdio: "pipe" });
  fs.writeFileSync(path.join(repoDir, "README.md"), "# test\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "pipe" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir, stdio: "pipe" });

  const stubNpm = path.join(binDir, "npm");
  fs.writeFileSync(
    stubNpm,
    `#!/usr/bin/env sh
printf '%s\\n' "$*" >> "${npmLog}"
exit 0
`,
    "utf8",
  );
  fs.chmodSync(stubNpm, 0o755);

  return { repoDir, binDir, npmLog };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("repo-infra contracts (WI-5)", () => {
  it("configures worktree-safe incremental tsc cache in tsconfig.json and ignores .loop-studio", () => {
    const tsconfig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.incremental).toBe(true);
    expect(tsconfig.compilerOptions.tsBuildInfoFile).toBe(
      "./.loop-studio/cache/tsconfig.tsbuildinfo",
    );

    const gitignore = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
    expect(gitignore).toMatch(/^\.loop-studio\/?$/m);

    const biome = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "biome.json"), "utf8"));
    expect(biome.files?.ignore).toContain(".loop-studio");
  });

  it("registers build:epic and telemetry:status scripts in package.json without adding dependencies", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
    expect(pkg.scripts["build:epic"]).toBe("node harness/scripts/epic-build.mjs");
    expect(pkg.scripts["telemetry:status"]).toBe(
      "node harness/scripts/ticket-telemetry.mjs status",
    );
    expect(pkg.dependencies).toBeUndefined();
  });

  it("keeps .githooks/pre-commit executable and blocks direct main commits during build while allowing wi/* and detached HEAD", () => {
    const hookPath = path.join(REPO_ROOT, ".githooks/pre-commit");
    const stat = fs.statSync(hookPath);
    expect(stat.mode & 0o111).not.toBe(0);

    const { repoDir, binDir, npmLog } = initTempRepoWithStubNpm();
    const envWithStub = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      LOOP_PHASE: "build",
    };

    // On main with LOOP_PHASE=build -> blocked
    const mainRes = spawnSync(hookPath, [], {
      cwd: repoDir,
      env: envWithStub,
      encoding: "utf8",
    });
    expect(mainRes.status).toBe(1);
    expect(mainRes.stderr).toMatch(/main/);
    expect(fs.existsSync(npmLog)).toBe(false);

    // On wi/* branch with LOOP_PHASE=build -> allowed
    execFileSync("git", ["checkout", "-b", "wi/35-test"], { cwd: repoDir, stdio: "pipe" });
    const wiRes = spawnSync(hookPath, [], {
      cwd: repoDir,
      env: envWithStub,
      encoding: "utf8",
    });
    expect(wiRes.status).toBe(0);

    // On detached HEAD with LOOP_PHASE=build -> allowed (detached-HEAD safe)
    execFileSync("git", ["checkout", "--detach", "HEAD"], { cwd: repoDir, stdio: "pipe" });
    const detachedRes = spawnSync(hookPath, [], {
      cwd: repoDir,
      env: envWithStub,
      encoding: "utf8",
    });
    expect(detachedRes.status).toBe(0);
  });

  it("keeps .githooks/pre-push executable, rejects pushes targeting refs/heads/main during build, and allows epic/* and wi/* pushes", () => {
    const hookPath = path.join(REPO_ROOT, ".githooks/pre-push");
    const stat = fs.statSync(hookPath);
    expect(stat.mode & 0o111).not.toBe(0);

    const { repoDir, binDir, npmLog } = initTempRepoWithStubNpm();
    const envBuild = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ""}`,
      LOOP_PHASE: "build",
    };

    // Even when on wi/* branch, pushing to refs/heads/main must be rejected
    execFileSync("git", ["checkout", "-b", "wi/35-test"], { cwd: repoDir, stdio: "pipe" });
    const pushToMain = spawnSync(hookPath, ["origin", "https://example.com/repo.git"], {
      cwd: repoDir,
      env: envBuild,
      input:
        "refs/heads/wi/35-test 1111111111111111111111111111111111111111 refs/heads/main 2222222222222222222222222222222222222222\n",
      encoding: "utf8",
    });
    expect(pushToMain.status).toBe(1);
    expect(pushToMain.stderr).toMatch(/main/);
    expect(fs.existsSync(npmLog)).toBe(false);

    // Pushing to refs/heads/epic/28-test is allowed and runs check:tier0
    const pushToEpic = spawnSync(hookPath, ["origin", "https://example.com/repo.git"], {
      cwd: repoDir,
      env: envBuild,
      input:
        "refs/heads/epic/28-test 1111111111111111111111111111111111111111 refs/heads/epic/28-test 0000000000000000000000000000000000000000\n",
      encoding: "utf8",
    });
    expect(pushToEpic.status).toBe(0);
    expect(fs.readFileSync(npmLog, "utf8")).toContain("run check:tier0");

    // Pushing to refs/heads/wi/35-test is allowed
    const pushToWi = spawnSync(hookPath, ["origin", "https://example.com/repo.git"], {
      cwd: repoDir,
      env: envBuild,
      input:
        "refs/heads/wi/35-test 1111111111111111111111111111111111111111 refs/heads/wi/35-test 0000000000000000000000000000000000000000\n",
      encoding: "utf8",
    });
    expect(pushToWi.status).toBe(0);

    // Empty stdin while on main during build is rejected
    execFileSync("git", ["checkout", "main"], { cwd: repoDir, stdio: "pipe" });
    const emptyOnMain = spawnSync(hookPath, ["origin", "https://example.com/repo.git"], {
      cwd: repoDir,
      env: envBuild,
      input: "",
      encoding: "utf8",
    });
    expect(emptyOnMain.status).toBe(1);
  });

  it("keeps ci.yml triggers/permissions minimal and expands harness paths-filter for repo-infra files", () => {
    const ci = YAML.parse(
      fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8"),
    );
    expect(ci.on.pull_request.branches).toEqual(["main", "epic/**"]);
    expect(ci.on.push.branches).toEqual(["main"]);
    expect(ci.permissions).toEqual({ contents: "read" });

    const filterStep = ci.jobs.tier0.steps.find((s: { id?: string }) => s.id === "filter");
    const filters = YAML.parse(filterStep.with.filters);
    expect(filters.harness).toEqual(
      expect.arrayContaining([
        "tsconfig*.json",
        "biome.json",
        "vitest.config.ts",
        ".gitignore",
        ".githooks/**",
        "scripts/**",
      ]),
    );
  });

  it("orders epic (default) ahead of trunk (opt-in) in .github/ISSUE_TEMPLATE/epic.yml", () => {
    const epicTemplate = YAML.parse(
      fs.readFileSync(path.join(REPO_ROOT, ".github/ISSUE_TEMPLATE/epic.yml"), "utf8"),
    );
    const branchModeField = epicTemplate.body.find(
      (field: { id?: string }) => field.id === "branch_mode",
    );
    const options: string[] = branchModeField.attributes.options;
    expect(options[0]).toMatch(/^epic \(default/);
    expect(options[1]).toMatch(/^trunk \(opt-in/);
  });

  it("documents epic-to-main, wi-to-main, and wi-to-epic linking footers in pull_request_template.md", () => {
    const template = fs.readFileSync(
      path.join(REPO_ROOT, ".github/pull_request_template.md"),
      "utf8",
    );
    expect(template).toContain("epic-to-main");
    expect(template).toContain("Closes #<epic>, Closes #<wi>");
    expect(template).toContain("wi-to-main");
    expect(template).toContain("Closes #<wi>");
    expect(template).toContain("wi-to-epic");
    expect(template).toContain("Relates to #<wi>");
  });

  it("seeds status:in-progress and status:awaiting-epic-pr idempotently in scripts/setup-github.sh", () => {
    const scriptPath = path.join(REPO_ROOT, "scripts/setup-github.sh");
    const stat = fs.statSync(scriptPath);
    expect(stat.mode & 0o111).not.toBe(0);

    const script = fs.readFileSync(scriptPath, "utf8");
    expect(script).toContain("status:in-progress|");
    expect(script).toContain("status:awaiting-epic-pr|");
    expect(script).toContain("--force");
  });
});
