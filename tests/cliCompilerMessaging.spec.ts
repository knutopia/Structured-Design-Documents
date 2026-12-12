import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const guide = readFileSync(new URL("../docs/doc_site/sdd_cli_tools/index.md", import.meta.url), "utf8")
  .replaceAll("\r\n", "\n");
const compileTab = guide.match(/^== sdd compile\n([\s\S]*?)^== sdd defaults$/m)?.[1] ?? "";
const exportArgs = "bundle/v0.2/examples/outcome_to_ia_trace.sdd --bundle bundle/v0.2/manifest.yaml";
const fileExample = `pnpm sdd compile ${exportArgs} --out ./outcome.json`;
const pipeExample = `pnpm --silent sdd compile ${exportArgs}`;

describe("published CLI compiler guidance", () => {
  it("describes when to skip export and why validation can find a missing component", () => {
    expect(compileTab).toContain("- Purpose: export the nodes and relationships in an SDD as JSON.");
    expect(compileTab).toContain("If you just want to check your SDD or make a diagram, you can skip `sdd compile`.");
    expect(compileTab).toContain("Both `sdd validate` and `sdd show` read your `.sdd` file and compile it for you.");
    expect(compileTab).toContain("The compiler checks the syntax of your file and the structure of the graph.");
    expect(compileTab).toContain("`sdd compile` can still export that reference. `sdd validate` applies the selected profile and tells you which component is missing.");
  });

  it("shows runnable file and pipe examples and documents the two streams", () => {
    expect(compileTab).toContain(`\`\`\`bash\n${fileExample}\n\`\`\``);
    expect(compileTab).toContain(`\`\`\`bash\n${pipeExample}\n\`\`\``);
    expect(compileTab).toContain("Without `--out`, the CLI writes the graph to standard output.");
    expect(compileTab).toContain("`--silent` keeps pnpm's own messages out of the JSON.");
    expect(compileTab).toContain("Use `--diagnostics json` if you want the diagnostics on `stderr` in JSON as well.");
  });

  it("preserves the starter flow heading link and shows how to save a graph", () => {
    const starterFlow = guide.match(/^### I Want to Export the Design Graph as JSON \{#i-want-structured-json-output\}\n([\s\S]*?)^## Practical Notes$/m)?.[1] ?? "";
    expect(starterFlow).toContain("Use `sdd compile` with `--out` to save the design graph in a file.");
    expect(starterFlow).toContain(`\`\`\`bash\n${fileExample}\n\`\`\``);
  });
});
