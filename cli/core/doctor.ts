export type DoctorCheck = { name: string; ok: boolean; detail: string };

export type DoctorFacts = {
  pins: { id: string; expected: string; actual: string | null }[];
  miseOnPath: boolean;
  nodeBins: { version: string; actual: string | null }[];
  worktrees: { feature: string; exists: boolean }[];
  modules: { feature: string; app: string; vite: boolean }[];
  caddy: { binary: boolean; version: string | null; expected: string };
};

export function assess(facts: DoctorFacts): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  for (const pin of facts.pins) {
    if (pin.actual === null) {
      checks.push({ name: `pin ${pin.id}`, ok: false, detail: "missing .node-version" });
    } else if (pin.actual !== pin.expected) {
      checks.push({
        name: `pin ${pin.id}`,
        ok: false,
        detail: `.node-version ${pin.actual} != workspace.config.json ${pin.expected}`,
      });
    } else {
      checks.push({ name: `pin ${pin.id}`, ok: true, detail: pin.actual });
    }
  }
  checks.push({
    name: "mise",
    ok: facts.miseOnPath,
    detail: facts.miseOnPath ? "on PATH" : "missing. Run ./scripts/install-mise.sh",
  });
  for (const bin of facts.nodeBins) {
    const ok = bin.actual === bin.version;
    checks.push({
      name: `node ${bin.version}`,
      ok,
      detail: bin.actual === null ? "not installed" : ok ? bin.actual : `running ${bin.actual}`,
    });
  }
  for (const tree of facts.worktrees) {
    checks.push({
      name: `worktree ${tree.feature}`,
      ok: tree.exists,
      detail: tree.exists ? "present" : "missing. Run ./scripts/mfe.sh setup",
    });
  }
  for (const mod of facts.modules) {
    checks.push({
      name: `modules ${mod.feature}/${mod.app}`,
      ok: mod.vite,
      detail: mod.vite ? "vite installed" : "missing node_modules. Run ./scripts/mfe.sh setup",
    });
  }
  const versionOk = facts.caddy.binary && facts.caddy.version === facts.caddy.expected;
  let detail = `missing bin/caddy ${facts.caddy.expected}`;
  if (facts.caddy.binary && versionOk) detail = facts.caddy.version ?? facts.caddy.expected;
  if (facts.caddy.binary && !versionOk) {
    detail = `version ${facts.caddy.version ?? "unknown"} != ${facts.caddy.expected}`;
  }
  checks.push({ name: "caddy", ok: versionOk, detail });
  return checks;
}

export function doctorExitCode(checks: DoctorCheck[]): number {
  return checks.every((check) => check.ok) ? 0 : 1;
}

export function formatDoctor(checks: DoctorCheck[]): string {
  const lines = checks.map((check) => `${check.ok ? "ok  " : "fail"}  ${check.name}  ${check.detail}`);
  const failed = checks.filter((check) => !check.ok).length;
  lines.push(failed === 0 ? "doctor ok" : `doctor ${failed} failed`);
  return `${lines.join("\n")}\n`;
}
