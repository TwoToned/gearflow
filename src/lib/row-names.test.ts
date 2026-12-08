import { describe, expect, it } from "vitest";
import { clientUnderJob, unlessSameName } from "./row-names";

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

describe("unlessSameName", () => {
  it("drops a contact that only repeats the client's name", () => {
    expect(unlessSameName("Adam Player", "Adam Player")).toBeUndefined();
    expect(unlessSameName("Maha Payne", "Building Commission NSW")).toBe("Maha Payne");
    expect(unlessSameName(null, "Acme")).toBeUndefined();
  });
});
