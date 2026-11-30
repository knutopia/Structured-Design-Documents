import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runCli } from "../src/cli/program.js";
import { guidedBack, type GuidedBack, type GuidedPromptAdapter, type GuidedPromptChoice } from "../src/cli/guidedAddition.js";

const dir = fs.mkdtempSync(path.resolve(".guided-v2-proof-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
class Script implements GuidedPromptAdapter {
  output: string[] = [];
  constructor(private choices: string[], private values: Record<string,string | string[]> = {}) {}
  async select<T>(r: { id: string; message: string; choices: GuidedPromptChoice<T>[]; back?: boolean; defaultIndex?: number }): Promise<T | GuidedBack> {
    if (r.id.endsWith(":restore")) expect(r.defaultIndex).toBe(0);
    const requested = this.choices.shift();
    if (requested === "BACK" && r.back) return guidedBack;
    const selected = r.choices.find(c => c.label.includes(requested ?? "\0"));
    this.output.push(`${r.message}\n${r.choices.map(c => c.label).join("\n")}\nSelected: ${selected?.label}\n`);
    if (!selected) throw new Error(`No match ${requested} for ${r.id}`);
    return selected.value;
  }
  async input(r: { message: string; defaultValue?: string }): Promise<string> { const supplied = this.values[r.message]; const value = (Array.isArray(supplied) ? supplied.shift() : supplied) ?? r.defaultValue ?? ""; this.output.push(`${r.message}${r.defaultValue === undefined ? "" : ` [${r.defaultValue}]`}: ${value}\n`); return value; }
  async confirm(): Promise<boolean> { return false; }
  close(): void {}
}
async function run(file: string, prompt: Script) {
  const errors: string[] = [];
  const result = await runCli(["node", "sdd", "add", file, "--bundle", path.resolve("bundle/v0.2/manifest.yaml")], { cwd: () => process.cwd(), createGuidedPrompt: () => prompt, stdout: x => prompt.output.push(x), stderr: x => errors.push(x) });
  return { code: result.exitCode, transcript: prompt.output.join(""), errors: errors.join("") };
}
describe("v2 guided CLI", () => {
  it("creates a missing empty diagram with warning acceptance and cancels without creating a file", async () => {
    const file = path.join(dir, "draft.sdd");
    const prompt = new Script(["Create a named diagram", "Scenario Flow", "Save", "Save anyway"], { Name: "Checkout" });
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript).toContain("This diagram has no members yet");
    expect(fs.readFileSync(file, "utf8")).toContain('Diagram DG-001 "Checkout"');
    expect(fs.readFileSync(file, "utf8")).toContain('diagram_type="scenario_flow"');
    const canceled = path.join(dir, "cancel.sdd");
    const cancel = await run(canceled, new Script(["Create a named diagram", "Scenario Flow", "Cancel"], { Name: "Canceled" }));
    expect(cancel.code, cancel.errors).toBe(0);
    expect(fs.existsSync(canceled)).toBe(false);
  });
  it("assigns only the chosen guarded relationship while preserving its existing target", async () => {
    const file = path.join(dir, "existing.sdd");
    const original = fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8");
    fs.writeFileSync(file, original);
    const prompt = new Script(["Add an existing", "Normal checkout", "Relationship", "condition: retry", "Done", "Save", "Save anyway"]);
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript).toContain("condition: retry");
    expect(result.transcript).toContain("Keep existing assignments: Payment recovery (DG-013)");
    const changed = fs.readFileSync(file, "utf8");
    expect(changed).toBe(original.replace("{retry} diagrams=DG-013", '{retry} diagrams="DG-012,DG-013"'));
  });
  it("retains submitted values when correcting a rejected form", async () => {
    const file = path.join(dir, "correct.sdd");
    fs.writeFileSync(file, fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8"));
    const prompt = new Script(["Add a standalone node", "ScenarioStep", "Correct the form", "Keep", "No", "Last position", "Leave unassigned", "Cancel"], { "New node Node ID": ["S-001", "S-004"], "New node Name": ["New step"], "New node Description": ["Retained description"] });
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript).toContain("New node Name [New step]: New step");
    expect(result.transcript).toContain("New node Description (previous: Retained description)");
    expect(result.transcript).toContain("Selected: Keep");
    expect(result.transcript).toContain("Canceled. No changes were made.");
    expect(fs.readFileSync(file, "utf8")).not.toContain("S-004");
  });
  it("shows the retained diagram type while correcting a duplicate ID", async () => {
    const file = path.join(dir, "correct-diagram.sdd");
    const original = fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8");
    fs.writeFileSync(file, original);
    const prompt = new Script(
      ["Create a named diagram", "Scenario Flow", "Correct the form", "Scenario Flow", "Last position", "Cancel"],
      { "Diagram ID": ["DG-012", "DG-015"], "Name": ["Another checkout"] }
    );
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript).toContain("Diagram type (previous: Scenario Flow)");
    expect(result.transcript).toContain("Keep Scenario Flow");
    expect(result.transcript).toContain("Name [Another checkout]: Another checkout");
    expect(fs.readFileSync(file, "utf8")).toBe(original);
  });
  it.each([
    ["Keep", "Temporary description"],
    ["Replace", "Choose a class"],
    ["Clear", undefined]
  ])("handles %s for restored optional text", async (choice, expected) => {
    const file = path.join(dir, `restored-${choice}.sdd`);
    const prompt = new Script(
      ["Add a standalone node", "Stage", "No", "Go back", "BACK", "Edit the form", choice, "No", "Save"],
      { "New node Node ID": ["G-200"], "New node Name": ["Reserve a place"], "New node Description": ["Temporary description", "Choose a class"] }
    );
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript).toContain("New node Description (previous: Temporary description)");
    expect(result.transcript).toContain(`Selected: ${choice}`);
    const source = fs.readFileSync(file, "utf8");
    if (expected) expect(source).toContain(`description="${expected}"`);
    else expect(source).not.toContain("description=");
  });
  it("does not restore cleared text after returning to the form again", async () => {
    const file = path.join(dir, "cleared-twice.sdd");
    const prompt = new Script(
      ["Add a standalone node", "Stage", "No", "Go back", "BACK", "Edit the form", "Clear", "No", "Go back", "BACK", "Edit the form", "No", "Save"],
      { "New node Node ID": ["G-201"], "New node Name": ["Reserve a place"], "New node Description": ["Temporary description", ""] }
    );
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript.match(/previous: Temporary description/g)).toHaveLength(1);
    expect(fs.readFileSync(file, "utf8")).not.toContain("description=");
  });
  it("keeps cleared text absent after validation correction", async () => {
    const file = path.join(dir, "cleared-corrected.sdd");
    const prompt = new Script(
      ["Add a standalone node", "Stage", "No", "Go back", "BACK", "Edit the form", "Clear", "Correct the form", "No", "Save"],
      { "New node Node ID": ["G-202", "bad id", "G-202"], "New node Name": ["Reserve a place"], "New node Description": ["Temporary description", ""] }
    );
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript.match(/previous: Temporary description/g)).toHaveLength(1);
    expect(fs.readFileSync(file, "utf8")).not.toContain("description=");
  });
  it("retains other advanced fields when clearing a restored description", async () => {
    const file = path.join(dir, "cleared-owner.sdd");
    const prompt = new Script(
      ["Add a standalone node", "Stage", "Yes", "Go back", "Go back", "BACK", "Edit the form", "Clear", "Yes", "Keep", "Save"],
      { "New node Node ID": ["G-203"], "New node Name": ["Reserve a place"], "New node Description": ["Temporary description"], "Owner (optional)": ["Design"] }
    );
    const result = await run(file, prompt);
    expect(result.code, result.errors + result.transcript).toBe(0);
    const source = fs.readFileSync(file, "utf8");
    expect(source, result.transcript).not.toContain("description=");
    expect(source, result.transcript).toContain('owner="Design"');
  });
  it("discards form drafts when Back changes to a different node type", async () => {
    const file = path.join(dir, "branch.sdd");
    fs.writeFileSync(file, fs.readFileSync("tests/fixtures/guided_named_diagrams.sdd", "utf8"));
    const prompt = new Script(["Add a standalone node", "ScenarioStep", "No", "BACK", "BACK", "Go back", "Metric", "No", "Last position", "Leave unassigned", "Cancel"], { "New node Node ID": ["S-004"], "New node Name": ["First draft", "Second draft"] });
    const result = await run(file, prompt);
    expect(result.code, result.errors).toBe(0);
    expect(result.transcript).toContain("New node Node ID [M-001]: M-001");
    expect(result.transcript).not.toContain("New node Name [First draft]");
  });
});
