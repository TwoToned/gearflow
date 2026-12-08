import { describe, expect, it } from "vitest";
import { clientUnderJob } from "./job-client-line";

describe("clientUnderJob", () => {
  it("prints the client when it differs from the job name", () => {
    expect(clientUnderJob("Splendour Main Stage", "Acme")).toBe("Acme");
  });

  it("hides a client that only repeats the job name", () => {
    expect(clientUnderJob("The Romeos Band", "The Romeos Band")).toBeUndefined();
    expect(clientUnderJob("the romeos band ", " The Romeos Band")).toBeUndefined();
  });

  it("prints nothing for a job with no client", () => {
    expect(clientUnderJob("Gala", null)).toBeUndefined();
    expect(clientUnderJob("Gala", "  ")).toBeUndefined();
  });

  it("keeps a client whose name only contains the job name", () => {
    expect(clientUnderJob("Romeos", "The Romeos Band")).toBe("The Romeos Band");
  });

  it("prints the client when the job has no name", () => {
    expect(clientUnderJob(undefined, "Acme")).toBe("Acme");
  });
});
