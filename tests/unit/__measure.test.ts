import { describe, it } from "vitest";
import { renderPages, renderPlaybook, SYSTEM_KNOWLEDGE } from "@/usecases/assistant/systemKnowledge";

describe("measure", () => {
  it("sizes", () => {
    for (const role of Object.keys(SYSTEM_KNOWLEDGE)) {
      const p = renderPlaybook(role).length;
      const g = renderPages(role).length;
      console.log(`${role}: playbook=${p} pages=${g} total=${p + g}`);
    }
  });
});
